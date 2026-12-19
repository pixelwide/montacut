import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  AnchorError,
  addAnchor,
  addClip,
  applyOps,
  buildReviewChecklist,
  changeClipSpeed,
  createState,
  deleteClip,
  formatChecklist,
  formatTime,
  moveClip,
  setResolved,
  trimClip,
  validateAnchor,
  validateClip,
} from '../../src/modules/monta-prep-reviewanchor/scripts/review/anchor.mjs';
import * as reviewIndex from '../../src/modules/monta-prep-reviewanchor/scripts/review/index.mjs';

function baseState() {
  return createState(
    [
      {
        id: 'clip-a',
        sourceLengthMs: 30000,
        sourceInMs: 2000,
        sourceOutMs: 22000,
        speed: 1,
        timelineStartMs: 10000,
      },
    ],
    [
      {
        commentId: 'c-1',
        clipId: 'clip-a',
        sourceInMs: 5000,
        sourceOutMs: 8000,
        timelineInMs: 13000,
        timelineOutMs: 16000,
        author: '편집자A',
        resolved: false,
      },
    ],
  );
}

function anchor(overrides = {}) {
  return {
    commentId: 'c-x',
    clipId: 'clip-a',
    sourceInMs: 5000,
    sourceOutMs: 8000,
    timelineInMs: 13000,
    timelineOutMs: 16000,
    author: '리뷰어B',
    resolved: false,
    ...overrides,
  };
}

test('정상 재계산: 트리밍으로 앞부분이 잘리면 앵커 타임라인이 당겨진다', () => {
  const state = baseState();
  trimClip(state, 'clip-a', { sourceInMs: 4000, sourceOutMs: 22000 });
  const a = state.anchors.get('c-1');
  assert.equal(a.status, 'ok');
  assert.deepEqual([a.sourceInMs, a.sourceOutMs], [5000, 8000]);
  // timelineStart 10000 + (5000 - 4000) = 11000
  assert.deepEqual([a.timelineInMs, a.timelineOutMs], [11000, 14000]);
});

test('정상 재계산: 클립 이동은 소스 오프셋을 유지하고 타임라인만 이동한다', () => {
  const state = baseState();
  moveClip(state, 'clip-a', { timelineStartMs: 25000 });
  const a = state.anchors.get('c-1');
  assert.equal(a.status, 'ok');
  assert.deepEqual([a.sourceInMs, a.sourceOutMs], [5000, 8000]);
  assert.deepEqual([a.timelineInMs, a.timelineOutMs], [28000, 31000]);
});

test('정상 재계산: 2배속은 타임라인 구간을 절반으로 줄인다', () => {
  const state = baseState();
  changeClipSpeed(state, 'clip-a', { speed: 2 });
  const a = state.anchors.get('c-1');
  assert.equal(a.status, 'ok');
  // 10000 + (5000-2000)/2 = 11500, 10000 + (8000-2000)/2 = 13000
  assert.deepEqual([a.timelineInMs, a.timelineOutMs], [11500, 13000]);
});

test('정상 재계산: 0.5배속은 타임라인 구간을 두 배로 늘린다', () => {
  const state = baseState();
  changeClipSpeed(state, 'clip-a', { speed: 0.5 });
  const a = state.anchors.get('c-1');
  assert.deepEqual([a.timelineInMs, a.timelineOutMs], [16000, 22000]);
});

test('부분 소실: 앵커 꼬리가 잘리면 partial_loss 경고와 클램핑된 구간을 남긴다', () => {
  const state = baseState();
  trimClip(state, 'clip-a', { sourceInMs: 2000, sourceOutMs: 6500 });
  const a = state.anchors.get('c-1');
  assert.equal(a.status, 'partial_loss');
  assert.equal(a.reason, 'trimmed');
  assert.deepEqual([a.sourceInMs, a.sourceOutMs], [5000, 6500]);
  assert.deepEqual([a.timelineInMs, a.timelineOutMs], [13000, 14500]);
  assert.equal(a.warnings.length, 1);
  assert.match(a.warnings[0], /partially trimmed/);
});

test('부분 소실: 앵커 앞부분이 잘려도 partial_loss로 남는다', () => {
  const state = baseState();
  trimClip(state, 'clip-a', { sourceInMs: 6000, sourceOutMs: 22000 });
  const a = state.anchors.get('c-1');
  assert.equal(a.status, 'partial_loss');
  assert.deepEqual([a.sourceInMs, a.sourceOutMs], [6000, 8000]);
  // clip.sourceInMs가 6000으로 바뀌었으므로 타임라인은 클립 시작(10000)부터 다시 매핑된다.
  assert.deepEqual([a.timelineInMs, a.timelineOutMs], [10000, 12000]);
});

test('고아: 클립 삭제 시 소속 앵커가 orphan(clip_deleted)로 분류되고 마지막 타임라인을 보존한다', () => {
  const state = baseState();
  deleteClip(state, 'clip-a');
  const a = state.anchors.get('c-1');
  assert.equal(a.status, 'orphan');
  assert.equal(a.reason, 'clip_deleted');
  assert.deepEqual([a.timelineInMs, a.timelineOutMs], [13000, 16000]);
  assert.match(a.warnings[0], /deleted/);
  assert.equal(state.clips.has('clip-a'), false);
});

test('고아: 트리밍으로 앵커가 완전히 벗어나면 orphan(trimmed_out), 다시 늘리면 복구된다', () => {
  const state = baseState();
  trimClip(state, 'clip-a', { sourceInMs: 9000, sourceOutMs: 22000 });
  let a = state.anchors.get('c-1');
  assert.equal(a.status, 'orphan');
  assert.equal(a.reason, 'trimmed_out');

  trimClip(state, 'clip-a', { sourceInMs: 4000, sourceOutMs: 22000 });
  a = state.anchors.get('c-1');
  assert.equal(a.status, 'ok');
  assert.deepEqual([a.timelineInMs, a.timelineOutMs], [11000, 14000]);
});

test('검증: 역전된 소스 구간 앵커를 거부한다', () => {
  const state = baseState();
  assert.throws(
    () => addAnchor(state, anchor({ sourceInMs: 8000, sourceOutMs: 8000 })),
    (err) => err instanceof AnchorError && err.code === 'INVERTED_RANGE',
  );
  assert.throws(
    () => addAnchor(state, anchor({ commentId: 'c-2', sourceInMs: 9000, sourceOutMs: 7000 })),
    (err) => err instanceof AnchorError && err.code === 'INVERTED_RANGE',
  );
});

test('검증: 역전된 타임라인 구간 앵커를 거부한다', () => {
  const state = baseState();
  const errors = validateAnchor(
    anchor({ timelineInMs: 15000, timelineOutMs: 12000 }),
    state.clips.get('clip-a'),
    new Set(state.anchors.keys()),
  );
  assert.equal(errors[0].code, 'INVERTED_RANGE');
  assert.equal(errors[0].field, 'timelineInMs');
});

test('검증: 소스 길이를 넘거나 음수인 앵커를 거부한다', () => {
  const state = baseState();
  assert.throws(
    () => addAnchor(state, anchor({ commentId: 'c-2', sourceInMs: 25000, sourceOutMs: 35000 })),
    (err) => err instanceof AnchorError && err.code === 'OUT_OF_SOURCE_BOUNDS',
  );
  assert.throws(
    () => addAnchor(state, anchor({ commentId: 'c-3', sourceInMs: -100, sourceOutMs: 1000 })),
    (err) => err instanceof AnchorError && err.code === 'OUT_OF_SOURCE_BOUNDS',
  );
});

test('검증: 중복 코멘트 ID를 거부한다', () => {
  const state = baseState();
  assert.throws(
    () => addAnchor(state, anchor({ commentId: 'c-1' })),
    (err) => err instanceof AnchorError && err.code === 'DUPLICATE_COMMENT_ID',
  );
  assert.equal(state.anchors.size, 1);
});

test('검증: 알 수 없는 클립과 잘못된 편집 값(속도 0, 역전 트림)을 거부한다', () => {
  const state = baseState();
  assert.throws(
    () => addAnchor(state, anchor({ commentId: 'c-9', clipId: 'clip-none' })),
    (err) => err instanceof AnchorError && err.code === 'UNKNOWN_CLIP',
  );
  assert.throws(
    () => changeClipSpeed(state, 'clip-a', { speed: 0 }),
    (err) => err instanceof AnchorError && err.code === 'INVALID_CLIP',
  );
  assert.throws(
    () => trimClip(state, 'clip-a', { sourceInMs: 5000, sourceOutMs: 4000 }),
    (err) => err instanceof AnchorError && err.code === 'INVERTED_RANGE',
  );
});

test('체크리스트: 미해결만 타임라인 순으로 정렬하고 고아는 뒤로 보낸다', () => {
  const state = createState(
    [
      {
        id: 'clip-a',
        sourceLengthMs: 30000,
        sourceInMs: 0,
        sourceOutMs: 20000,
        speed: 1,
        timelineStartMs: 0,
      },
      {
        id: 'clip-b',
        sourceLengthMs: 30000,
        sourceInMs: 0,
        sourceOutMs: 20000,
        speed: 1,
        timelineStartMs: 30000,
      },
    ],
    [
      anchor({ commentId: 'c-late', clipId: 'clip-b', sourceInMs: 5000, sourceOutMs: 7000, timelineInMs: 35000, timelineOutMs: 37000 }),
      anchor({ commentId: 'c-orphan', clipId: 'clip-b', sourceInMs: 1000, sourceOutMs: 2000, timelineInMs: 31000, timelineOutMs: 32000 }),
      anchor({ commentId: 'c-early', clipId: 'clip-a', sourceInMs: 1000, sourceOutMs: 3000, timelineInMs: 1000, timelineOutMs: 3000 }),
      anchor({ commentId: 'c-done', clipId: 'clip-a', sourceInMs: 4000, sourceOutMs: 5000, timelineInMs: 4000, timelineOutMs: 5000, resolved: true }),
      anchor({ commentId: 'c-partial', clipId: 'clip-a', sourceInMs: 15000, sourceOutMs: 19000, timelineInMs: 15000, timelineOutMs: 19000 }),
    ],
  );
  trimClip(state, 'clip-a', { sourceInMs: 0, sourceOutMs: 17000 });
  deleteClip(state, 'clip-b');

  const items = buildReviewChecklist(state);
  assert.deepEqual(
    items.map((i) => i.commentId),
    ['c-early', 'c-partial', 'c-orphan', 'c-late'],
  );
  assert.equal(items[1].status, 'partial_loss');
  assert.equal(items[2].status, 'orphan');
  assert.equal(items[3].status, 'orphan');

  const md = formatChecklist(state);
  assert.match(md, /미해결 4건/);
  assert.match(md, /00:01\.000–00:03\.000 · clip-a · c-early/);
  assert.match(md, /⚠ 부분 소실/);
  assert.match(md, /\[고아\] 00:31\.000–00:32\.000 · clip-b · c-orphan/);
  assert.doesNotMatch(md, /c-done/);

  setResolved(state, 'c-early');
  assert.deepEqual(
    buildReviewChecklist(state).map((i) => i.commentId),
    ['c-partial', 'c-orphan', 'c-late'],
  );
});

test('합성 픽스처: 트림·이동·속도·삭제 시나리오가 기대 상태와 체크리스트를 만든다', () => {
  const fixture = JSON.parse(readFileSync(new URL('../../src/modules/monta-prep-reviewanchor/fixtures/synthetic.json', import.meta.url), 'utf8'));
  const state = createState(fixture.clips, fixture.anchors);
  applyOps(state, fixture.ops);

  const c1 = state.anchors.get('c-001');
  assert.equal(c1.status, 'ok');
  assert.deepEqual([c1.sourceInMs, c1.sourceOutMs], [2000, 4000]);
  assert.deepEqual([c1.timelineInMs, c1.timelineOutMs], [1000, 3000]);

  const c2 = state.anchors.get('c-002');
  assert.equal(c2.status, 'partial_loss');
  assert.deepEqual([c2.sourceInMs, c2.sourceOutMs], [15000, 17000]);
  assert.deepEqual([c2.timelineInMs, c2.timelineOutMs], [14000, 16000]);

  const c3 = state.anchors.get('c-003');
  assert.equal(c3.status, 'ok');
  assert.deepEqual([c3.sourceInMs, c3.sourceOutMs], [10000, 16000]);
  // clip-demo: start 22000, sourceIn 5000, speed 2
  assert.deepEqual([c3.timelineInMs, c3.timelineOutMs], [24500, 27500]);

  const c4 = state.anchors.get('c-004');
  assert.equal(c4.resolved, true);
  assert.deepEqual([c4.timelineInMs, c4.timelineOutMs], [34500, 36500]);

  const c5 = state.anchors.get('c-005');
  assert.equal(c5.status, 'orphan');
  assert.equal(c5.reason, 'clip_deleted');
  assert.deepEqual([c5.timelineInMs, c5.timelineOutMs], [51000, 55000]);

  assert.deepEqual(
    buildReviewChecklist(state).map((i) => i.commentId),
    ['c-001', 'c-002', 'c-003', 'c-005'],
  );
});

test('시간 표기: 밀리초를 mm:ss.SSS로 포맷한다', () => {
  assert.equal(formatTime(0), '00:00.000');
  assert.equal(formatTime(1000), '00:01.000');
  assert.equal(formatTime(65000), '01:05.000');
  assert.equal(formatTime(3599999), '59:59.999');
});

// ---- 경계·오류 보강 ----

test('검증 보강: null/비객체 앵커는 TypeError가 아니라 INVALID_ANCHOR로 거부한다', () => {
  const state = baseState();
  for (const bad of [null, undefined, 'anchor', 42]) {
    assert.throws(
      () => addAnchor(state, bad),
      (err) => err instanceof AnchorError && err.code === 'INVALID_ANCHOR',
    );
  }
  assert.equal(state.anchors.size, 1);
});

test('검증 보강: clipId가 없거나 공백인 앵커는 UNKNOWN_CLIP이 아니라 INVALID_ANCHOR로 거부한다', () => {
  const state = baseState();
  for (const badClipId of [undefined, '', '   ', 123]) {
    assert.throws(
      () => addAnchor(state, anchor({ commentId: 'c-bad', clipId: badClipId })),
      (err) => err instanceof AnchorError && err.code === 'INVALID_ANCHOR',
    );
  }
  assert.equal(state.anchors.size, 1);
});

test('검증 보강: 작성자/해결 여부/비유한 수치 오류를 INVALID_ANCHOR로 모은다', () => {
  const state = baseState();
  const clip = state.clips.get('clip-a');
  const errors = validateAnchor(
    anchor({
      commentId: 'c-bad',
      author: '   ',
      resolved: 'false',
      sourceInMs: Number.NaN,
      timelineInMs: Number.POSITIVE_INFINITY,
    }),
    clip,
    new Set(state.anchors.keys()),
  );
  assert.equal(errors.filter((e) => e.code === 'INVALID_ANCHOR').length >= 4, true);
  assert.deepEqual(
    errors.map((e) => e.field).filter(Boolean).sort(),
    ['author', 'resolved', 'sourceInMs', 'timelineInMs'],
  );
});

test('검증 보강: 타임라인 음수와 0길이 타임라인 경계', () => {
  const state = baseState();
  const clip = state.clips.get('clip-a');
  const neg = validateAnchor(anchor({ commentId: 'c-neg', timelineInMs: -1, timelineOutMs: 100 }), clip);
  assert.equal(neg[0].code, 'INVALID_ANCHOR');
  assert.equal(neg[0].field, 'timelineInMs');

  const zeroLen = validateAnchor(anchor({ commentId: 'c-zero', timelineInMs: 13000, timelineOutMs: 13000 }), clip);
  assert.deepEqual(zeroLen, []);
});

test('검증 보강: 클립 소스 범위와 겹치지 않는 앵커(접촉 경계 포함)를 OUT_OF_CLIP_RANGE로 거부한다', () => {
  const state = baseState();
  // clip-a source range = [2000, 22000)
  assert.throws(
    () => addAnchor(state, anchor({ commentId: 'c-2', sourceInMs: 0, sourceOutMs: 2000 })),
    (err) => err instanceof AnchorError && err.code === 'OUT_OF_CLIP_RANGE',
  );
  assert.throws(
    () => addAnchor(state, anchor({ commentId: 'c-3', sourceInMs: 22000, sourceOutMs: 23000 })),
    (err) => err instanceof AnchorError && err.code === 'OUT_OF_CLIP_RANGE',
  );
});

test('정상 재계산: 저장된 타임라인 입력값보다 클립 매핑 파생값이 정본이다', () => {
  const state = baseState();
  const added = addAnchor(
    state,
    anchor({ commentId: 'c-stale', timelineInMs: 99999, timelineOutMs: 100000 }),
  );
  assert.deepEqual([added.timelineInMs, added.timelineOutMs], [13000, 16000]);
});

test('클립 검증: 잘못된 클립 값과 중복 클립 ID를 거부한다', () => {
  const state = baseState();
  assert.throws(
    () => addClip(state, { ...state.clips.get('clip-a') }),
    (err) => err instanceof AnchorError && err.code === 'DUPLICATE_CLIP_ID',
  );
  assert.throws(
    () => addClip(state, { id: 'clip-bad', sourceLengthMs: 1000, sourceInMs: 600, sourceOutMs: 500, speed: 1, timelineStartMs: 0 }),
    (err) => err instanceof AnchorError && err.code === 'INVERTED_RANGE',
  );
  assert.throws(
    () => addClip(state, { id: 'clip-bad', sourceLengthMs: 1000, sourceInMs: 0, sourceOutMs: 1001, speed: 1, timelineStartMs: 0 }),
    (err) => err instanceof AnchorError && err.code === 'OUT_OF_SOURCE_BOUNDS',
  );
  assert.throws(
    () => addClip(state, { id: 'clip-bad', sourceLengthMs: 1000, sourceInMs: 0, sourceOutMs: 500, speed: 0, timelineStartMs: 0 }),
    (err) => err instanceof AnchorError && err.code === 'INVALID_CLIP',
  );
  assert.throws(
    () => addClip(state, { id: 'clip-bad', sourceLengthMs: 1000, sourceInMs: 0, sourceOutMs: 500, speed: 1, timelineStartMs: -1 }),
    (err) => err instanceof AnchorError && err.code === 'INVALID_CLIP',
  );
  const nullErrors = validateClip(null);
  assert.equal(nullErrors[0].code, 'INVALID_CLIP');
});

test('편집 검증 보강: 트림 범위 초과/음수/비유한값과 알 수 없는 클립을 거부한다', () => {
  const state = baseState();
  assert.throws(
    () => trimClip(state, 'clip-none', { sourceInMs: 0, sourceOutMs: 1000 }),
    (err) => err instanceof AnchorError && err.code === 'UNKNOWN_CLIP',
  );
  assert.throws(
    () => trimClip(state, 'clip-a', { sourceInMs: -1, sourceOutMs: 10000 }),
    (err) => err instanceof AnchorError && err.code === 'OUT_OF_SOURCE_BOUNDS',
  );
  assert.throws(
    () => trimClip(state, 'clip-a', { sourceInMs: 0, sourceOutMs: 30001 }),
    (err) => err instanceof AnchorError && err.code === 'OUT_OF_SOURCE_BOUNDS',
  );
  assert.throws(
    () => trimClip(state, 'clip-a', { sourceInMs: Number.NaN, sourceOutMs: 10000 }),
    (err) => err instanceof AnchorError && err.code === 'INVALID_CLIP',
  );
  assert.throws(
    () => trimClip(state, 'clip-a', { sourceInMs: 0, sourceOutMs: Number.POSITIVE_INFINITY }),
    (err) => err instanceof AnchorError && err.code === 'INVALID_CLIP',
  );
  // 실패한 편집은 클립/앵커를 변경하지 않는다.
  assert.equal(state.clips.get('clip-a').sourceInMs, 2000);
  assert.equal(state.anchors.get('c-1').status, 'ok');
});

test('편집 검증 보강: 이동/속도 변경의 음수·비유한값을 거부한다', () => {
  const state = baseState();
  for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => moveClip(state, 'clip-a', { timelineStartMs: bad }),
      (err) => err instanceof AnchorError && err.code === 'INVALID_CLIP',
    );
    assert.throws(
      () => changeClipSpeed(state, 'clip-a', { speed: bad }),
      (err) => err instanceof AnchorError && err.code === 'INVALID_CLIP',
    );
  }
  assert.throws(
    () => moveClip(state, 'clip-none', { timelineStartMs: 0 }),
    (err) => err instanceof AnchorError && err.code === 'UNKNOWN_CLIP',
  );
  assert.throws(
    () => changeClipSpeed(state, 'clip-none', { speed: 1 }),
    (err) => err instanceof AnchorError && err.code === 'UNKNOWN_CLIP',
  );
});

test('편집 검증 보강: 알 수 없는 코멘트 삭제/해결과 해결 토글', () => {
  const state = baseState();
  assert.throws(
    () => deleteClip(state, 'clip-none'),
    (err) => err instanceof AnchorError && err.code === 'UNKNOWN_CLIP',
  );
  assert.throws(
    () => setResolved(state, 'c-none'),
    (err) => err instanceof AnchorError && err.code === 'UNKNOWN_COMMENT',
  );
  setResolved(state, 'c-1', true);
  assert.equal(state.anchors.get('c-1').resolved, true);
  setResolved(state, 'c-1', false);
  assert.equal(state.anchors.get('c-1').resolved, false);
});

test('applyOps: resolve 연산과 알 수 없는/비객체 연산 오류', () => {
  const state = baseState();
  applyOps(state, [{ op: 'resolve', commentId: 'c-1' }]);
  assert.equal(state.anchors.get('c-1').resolved, true);
  applyOps(state, [{ op: 'resolve', commentId: 'c-1', resolved: false }]);
  assert.equal(state.anchors.get('c-1').resolved, false);

  assert.throws(
    () => applyOps(state, [{ op: 'nope' }]),
    (err) => err instanceof AnchorError && err.code === 'UNKNOWN_OP',
  );
  assert.throws(
    () => applyOps(state, [null]),
    (err) => err instanceof AnchorError && err.code === 'UNKNOWN_OP',
  );
  assert.throws(
    () => applyOps(state, 'not-array'),
    (err) => err instanceof AnchorError && err.code === 'UNKNOWN_OP',
  );
  assert.throws(
    () => applyOps(state, null),
    (err) => err instanceof AnchorError && err.code === 'UNKNOWN_OP',
  );
  assert.equal(applyOps(state, undefined), state);
});

test('createState: null/undefined 컬렉션을 빈 상태로 처리한다', () => {
  assert.equal(createState(null, null).clips.size, 0);
  assert.equal(createState(undefined, undefined).anchors.size, 0);
  const state = createState(null, null);
  assert.deepEqual(buildReviewChecklist(state), []);
});

test('고아 복구: 완전 소실 후 일부만 겹치면 partial_loss로 복구된다', () => {
  const state = baseState();
  trimClip(state, 'clip-a', { sourceInMs: 9000, sourceOutMs: 22000 });
  let a = state.anchors.get('c-1');
  assert.equal(a.status, 'orphan');
  assert.equal(a.reason, 'trimmed_out');
  assert.deepEqual([a.sourceInMs, a.sourceOutMs], [5000, 8000]);

  trimClip(state, 'clip-a', { sourceInMs: 7000, sourceOutMs: 22000 });
  a = state.anchors.get('c-1');
  assert.equal(a.status, 'partial_loss');
  assert.equal(a.reason, 'trimmed');
  assert.deepEqual([a.sourceInMs, a.sourceOutMs], [7000, 8000]);
  assert.deepEqual([a.timelineInMs, a.timelineOutMs], [10000, 11000]);
});

test('고아 타임라인: 이동·속도 변경 중에는 마지막 타임라인을 보존하고 삭제 시 사유를 바꾼다', () => {
  const state = baseState();
  trimClip(state, 'clip-a', { sourceInMs: 9000, sourceOutMs: 22000 });
  moveClip(state, 'clip-a', { timelineStartMs: 50000 });
  changeClipSpeed(state, 'clip-a', { speed: 2 });
  let a = state.anchors.get('c-1');
  assert.equal(a.status, 'orphan');
  assert.deepEqual([a.timelineInMs, a.timelineOutMs], [13000, 16000]);

  deleteClip(state, 'clip-a');
  a = state.anchors.get('c-1');
  assert.equal(a.status, 'orphan');
  assert.equal(a.reason, 'clip_deleted');
  assert.deepEqual([a.timelineInMs, a.timelineOutMs], [13000, 16000]);
});

test('체크리스트: 미해결 0건 메시지와 해결 항목 제외', () => {
  const empty = createState();
  assert.match(formatChecklist(empty), /미해결 0건/);
  assert.match(formatChecklist(empty), /미해결 코멘트 없음/);

  const state = baseState();
  setResolved(state, 'c-1', true);
  assert.deepEqual(buildReviewChecklist(state), []);
  assert.match(formatChecklist(state), /미해결 0건/);
});

test('시간 표기: 음수와 반올림 경계', () => {
  assert.equal(formatTime(-1), '-00:00.001');
  assert.equal(formatTime(59999.6), '01:00.000');
  assert.equal(formatTime(-65000), '-01:05.000');
});

test('index.mjs 가 공개 API를 재수출한다', () => {
  assert.equal(reviewIndex.AnchorError, AnchorError);
  assert.equal(reviewIndex.createState, createState);
  assert.equal(reviewIndex.addAnchor, addAnchor);
  assert.equal(reviewIndex.applyOps, applyOps);
  assert.equal(reviewIndex.formatChecklist, formatChecklist);
});

test('CLI: 기본 합성 픽스처를 읽어 체크리스트와 상태 요약을 출력한다', () => {
  const cliPath = fileURLToPath(new URL('../../src/modules/monta-prep-reviewanchor/scripts/review/cli.mjs', import.meta.url));
  const out = execFileSync(process.execPath, [cliPath], { encoding: 'utf8' });
  assert.match(out, /미해결 4건/);
  assert.match(out, /c-001/);
  assert.match(out, /c-005 \[clip-outro\] status=orphan \(clip_deleted\)/);
  assert.match(out, /## 앵커 상태 요약/);
});
