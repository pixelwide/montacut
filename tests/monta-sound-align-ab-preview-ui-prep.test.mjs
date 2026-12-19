import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AB_PREVIEW_SCHEMA_VERSION,
  AB_RECIPE_VERSION,
  AB_SIDES,
  AB_DECISIONS,
  DEFAULT_SIDE,
  AB_ICONS,
  createAbPreviewState,
  normalizeAbPreviewState,
  getClip,
  getClipComparison,
  getClipComparisons,
  setActiveSide,
  toggleActiveSide,
  setPlayhead,
  acceptClip,
  rejectClip,
  acceptAllClips,
  rejectAllClips,
  resetDecisions,
  getAbPreviewSummary,
  getAbPreviewModel,
  getAlignResult,
  serializeAbPreviewState,
  parseAbPreviewState,
  executeAbCommand,
  runAbRecipe,
} from '../src/modules/monta-sound-align-ab-preview-ui-prep.mjs';

const rawClips = () => [
  { clipId: 'c1', trackId: 't1', originalStartMs: 1000, alignedStartMs: 1600, durationMs: 2000 },
  { clipId: 'c2', trackId: 't1', originalStartMs: 5000, alignedStartMs: 4400, durationMs: 1500 },
  { clipId: 'c3', trackId: 't2', originalStartMs: 3000, alignedStartMs: 3000, durationMs: 800 },
];

const fresh = (extra = {}) => createAbPreviewState({
  clips: rawClips(),
  activeSide: 'before',
  playheadMs: 2500,
  ...extra,
});

test('초기 상태: 기본은 전(before), 입력 불변·동결, 이동량 계산이 결정적이다', () => {
  const input = rawClips();
  const s = createAbPreviewState({ clips: input, playheadMs: 2500 });
  assert.equal(s.version, AB_PREVIEW_SCHEMA_VERSION);
  assert.equal(s.activeSide, DEFAULT_SIDE);
  assert.equal(s.playheadMs, 2500);
  assert.ok(Object.isFrozen(s) && Object.isFrozen(s.clips) && Object.isFrozen(s.clips[0]));
  assert.deepEqual(AB_SIDES, ['before', 'after']);
  assert.deepEqual(AB_DECISIONS, ['pending', 'accepted', 'rejected']);
  assert.deepEqual(s.clips.map((c) => c.deltaMs), [600, -600, 0]);
  assert.deepEqual(s.clips.map((c) => c.decision), ['pending', 'pending', 'pending']);
  assert.deepEqual(s.clips.map((c) => c.durationMs), [2000, 1500, 800]);
  assert.equal(input[0].deltaMs, undefined, 'input array/objects are not mutated');
  assert.deepEqual(createAbPreviewState({ clips: [] }).clips, []);
});

test('클립별 원래 위치·정렬 위치·이동량·유효 위치를 표시한다', () => {
  const s = fresh();
  const rowsBefore = getClipComparisons(s);
  assert.equal(rowsBefore.length, 3);
  assert.deepEqual(rowsBefore.map((r) => [r.originalStartMs, r.alignedStartMs, r.deltaMs]), [
    [1000, 1600, 600],
    [5000, 4400, -600],
    [3000, 3000, 0],
  ]);
  assert.deepEqual(rowsBefore.map((r) => r.effectiveStartMs), [1000, 5000, 3000]);
  assert.deepEqual(rowsBefore.map((r) => r.appliedDeltaMs), [0, 0, 0]);
  assert.deepEqual(rowsBefore.map((r) => r.changed), [true, true, false]);

  const sAfter = setActiveSide(s, 'after');
  const rowsAfter = getClipComparisons(sAfter);
  assert.deepEqual(rowsAfter.map((r) => r.effectiveStartMs), [1600, 4400, 3000]);
  assert.deepEqual(rowsAfter.map((r) => r.appliedDeltaMs), [600, -600, 0]);

  assert.deepEqual(getClip(s, 'c2'), s.clips[1]);
  assert.equal(getClipComparison(s, 'c2').deltaMs, -600);
  assert.equal(getClipComparison(sAfter, 'c2').effectiveStartMs, 4400);
  assert.ok(Object.isFrozen(rowsAfter) && Object.isFrozen(rowsAfter[0]));
});

test('전후 토글 시 재생헤드가 유지되고 before/after 유효 위치가 전환된다', () => {
  let s = setPlayhead(fresh(), 4321.5);
  s = toggleActiveSide(s);
  assert.equal(s.activeSide, 'after');
  assert.equal(s.playheadMs, 4321.5);
  assert.equal(getClipComparison(s, 'c1').effectiveStartMs, 1600);
  assert.equal(getClipComparison(s, 'c1').originalStartMs, 1000);

  s = toggleActiveSide(s);
  assert.equal(s.activeSide, 'before');
  assert.equal(s.playheadMs, 4321.5);
  assert.equal(getClipComparison(s, 'c1').effectiveStartMs, 1000);

  s = toggleActiveSide(toggleActiveSide(setPlayhead(s, 0)));
  assert.equal(s.playheadMs, 0);
  assert.equal(s.activeSide, 'before');

  const same = setActiveSide(s, 'before');
  assert.deepEqual(same, s);
  assert.equal(toggleActiveSide(s).playheadMs, s.playheadMs);
  assert.throws(() => setActiveSide(s, 'middle'), RangeError);
  assert.throws(() => setPlayhead(s, -1), RangeError);
  assert.throws(() => setPlayhead(s, Number.NaN), RangeError);
});

test('클립별 수락/거절과 거절 시 원래 위치 복원', () => {
  let s = setActiveSide(fresh(), 'after');
  s = rejectClip(s, 'c1');
  assert.equal(getClip(s, 'c1').decision, 'rejected');
  const c1 = getClipComparison(s, 'c1');
  assert.equal(c1.restored, true);
  assert.equal(c1.effectiveStartMs, 1000, 'rejected clip is restored to original position');
  assert.equal(c1.appliedDeltaMs, 0);
  assert.equal(c1.deltaMs, 600, 'proposed move is still visible');

  s = acceptClip(s, 'c2');
  assert.equal(getClip(s, 'c2').decision, 'accepted');
  assert.equal(getClipComparison(s, 'c2').effectiveStartMs, 4400);

  // before side always shows original positions regardless of decisions
  const before = setActiveSide(s, 'before');
  assert.equal(getClipComparison(before, 'c2').effectiveStartMs, 5000);
  assert.equal(getClipComparison(before, 'c1').effectiveStartMs, 1000);

  const same = rejectClip(s, 'c1');
  assert.deepEqual(same, s, 'repeated decision is idempotent');
  assert.throws(() => acceptClip(s, 'missing'), RangeError);
  assert.throws(() => rejectClip(s, ''), TypeError);
});

test('일괄 수락/거절/초기화와 요약 집계', () => {
  let s = fresh();
  assert.deepEqual(getAbPreviewSummary(s), {
    total: 3, pending: 3, accepted: 0, rejected: 0, movedClips: 2, appliedMoves: 2, restoredClips: 0,
  });
  s = rejectClip(s, 'c1');
  assert.deepEqual(getAbPreviewSummary(s), {
    total: 3, pending: 2, accepted: 0, rejected: 1, movedClips: 2, appliedMoves: 1, restoredClips: 1,
  });
  s = acceptAllClips(s);
  assert.deepEqual(s.clips.map((c) => c.decision), ['accepted', 'accepted', 'accepted']);
  assert.deepEqual(acceptAllClips(s), s);
  s = rejectAllClips(s);
  assert.deepEqual(s.clips.map((c) => c.decision), ['rejected', 'rejected', 'rejected']);
  assert.equal(getAbPreviewSummary(s).appliedMoves, 0);
  s = resetDecisions(s);
  assert.deepEqual(s.clips.map((c) => c.decision), ['pending', 'pending', 'pending']);
});

test('확정 배치(getAlignResult): 거절 클립만 원래 위치로 복원되고 나머지는 정렬 위치 유지', () => {
  let s = rejectClip(fresh(), 'c1');
  s = acceptClip(s, 'c2');
  const result = getAlignResult(s);
  assert.deepEqual(result.clips.map((c) => c.startMs), [1000, 4400, 3000]);
  assert.deepEqual(result.clips.map((c) => c.restored), [true, false, false]);
  assert.deepEqual(result.clips.map((c) => c.appliedDeltaMs), [0, -600, 0]);
  assert.deepEqual(result.acceptedClipIds, ['c2']);
  assert.deepEqual(result.rejectedClipIds, ['c1']);
  assert.deepEqual(result.pendingClipIds, ['c3']);
  assert.equal(result.playheadMs, 2500);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.clips[0]));
});

test('아이콘 중심 UI 모델: 토글·배지·수락/거절 아이콘과 짧은 라벨만 제공한다', () => {
  let s = fresh();
  let model = getAbPreviewModel(s);
  assert.equal(model.activeSide, 'before');
  assert.equal(model.toggle.nextSide, 'after');
  assert.equal(model.toggle.icon, AB_ICONS.TOGGLE_BEFORE);
  assert.deepEqual(model.toggle.labels, { before: '전', after: '후' });
  assert.equal(model.clips[0].badge.icon, AB_ICONS.MOVED);
  assert.equal(model.clips[2].badge.icon, AB_ICONS.UNCHANGED);
  assert.equal(model.clips[0].actions.accept.icon, AB_ICONS.ACCEPT);
  assert.equal(model.clips[0].actions.reject.icon, AB_ICONS.REJECT);
  assert.equal(model.playheadMs, 2500);

  s = rejectClip(toggleActiveSide(s), 'c1');
  model = getAbPreviewModel(s);
  assert.equal(model.toggle.nextSide, 'before');
  assert.equal(model.toggle.icon, AB_ICONS.TOGGLE_AFTER);
  assert.equal(model.clips[0].badge.icon, AB_ICONS.RESTORED);
  assert.equal(model.clips[0].effectiveStartMs, 1000);
  assert.equal(model.clips[0].decision, 'rejected');
  assert.equal(model.summary.restoredClips, 1);
  assert.ok(Object.isFrozen(model) && Object.isFrozen(model.clips[0].badge));
});

test('AI/API 명령 실행이 UI 전이와 동일한 상태를 만든다', () => {
  let s = fresh();
  s = executeAbCommand(s, { type: 'toggleSide' });
  assert.equal(s.activeSide, 'after');
  assert.equal(s.playheadMs, 2500);
  s = executeAbCommand(s, { type: 'setSide', side: 'before' });
  assert.equal(s.activeSide, 'before');
  s = executeAbCommand(s, { type: 'setPlayhead', playheadMs: 900 });
  assert.equal(s.playheadMs, 900);
  s = executeAbCommand(s, { type: 'reject', clipId: 'c1' });
  s = executeAbCommand(s, { type: 'accept', clipId: 'c2' });
  assert.deepEqual(s.clips.map((c) => c.decision), ['rejected', 'accepted', 'pending']);
  s = executeAbCommand(s, { type: 'rejectAll' });
  assert.deepEqual(s.clips.map((c) => c.decision), ['rejected', 'rejected', 'rejected']);
  s = executeAbCommand(s, { type: 'acceptAll' });
  assert.deepEqual(s.clips.map((c) => c.decision), ['accepted', 'accepted', 'accepted']);
  s = executeAbCommand(s, { type: 'resetDecisions' });
  assert.deepEqual(s.clips.map((c) => c.decision), ['pending', 'pending', 'pending']);

  const direct = rejectClip(acceptClip(toggleActiveSide(fresh()), 'c2'), 'c1');
  const viaCommand = executeAbCommand(
    executeAbCommand(executeAbCommand(fresh(), { type: 'toggleSide' }), { type: 'accept', clipId: 'c2' }),
    { type: 'reject', clipId: 'c1' },
  );
  assert.deepEqual(viaCommand, direct);

  assert.throws(() => executeAbCommand(s, { type: 'unknown' }), RangeError);
  assert.throws(() => executeAbCommand(s, null), TypeError);
  assert.throws(() => executeAbCommand(s, { type: 'setSide', side: 'x' }), RangeError);
  assert.throws(() => executeAbCommand(s, { type: 'accept', clipId: 'nope' }), RangeError);
});

test('AI 레시피(객체·JSON 문자열·배열)로 비교 토글과 수락·거절을 순차 실행한다', () => {
  const recipe = {
    version: AB_RECIPE_VERSION,
    steps: [
      { type: 'setPlayhead', playheadMs: 777 },
      { type: 'toggleSide' },
      { type: 'reject', clipId: 'c1' },
      { type: 'accept', clipId: 'c2' },
      { type: 'setSide', side: 'before' },
      { type: 'toggleSide' },
    ],
  };
  const s = runAbRecipe(fresh(), recipe);
  assert.equal(s.activeSide, 'after');
  assert.equal(s.playheadMs, 777);
  assert.deepEqual(s.clips.map((c) => c.decision), ['rejected', 'accepted', 'pending']);
  assert.equal(getClipComparison(s, 'c1').effectiveStartMs, 1000);
  assert.equal(getClipComparison(s, 'c2').effectiveStartMs, 4400);

  assert.deepEqual(runAbRecipe(fresh(), JSON.stringify(recipe)), s);
  assert.deepEqual(runAbRecipe(fresh(), recipe.steps), s);
  assert.deepEqual(runAbRecipe(fresh(), { steps: [] }), fresh());

  assert.throws(() => runAbRecipe(fresh(), { version: 9, steps: [] }), RangeError);
  assert.throws(() => runAbRecipe(fresh(), { steps: [{ type: 'nope' }] }), RangeError);
  assert.throws(() => runAbRecipe(fresh(), '{bad json'), SyntaxError);
  assert.throws(() => runAbRecipe(fresh(), { version: 1 }), TypeError);
  assert.throws(() => runAbRecipe(fresh(), { steps: [null] }), TypeError);
});

test('직렬화·복원이 사이드·재생헤드·결정·클립 위치를 그대로 왕복한다', () => {
  let s = fresh();
  s = setPlayhead(toggleActiveSide(s), 1234.5);
  s = rejectClip(s, 'c1');
  s = acceptClip(s, 'c2');
  const json = serializeAbPreviewState(s);
  const restored = parseAbPreviewState(json);
  assert.deepEqual(restored, s);
  assert.ok(Object.isFrozen(restored) && Object.isFrozen(restored.clips[0]));
  assert.deepEqual(parseAbPreviewState(JSON.parse(json)), s);

  assert.throws(() => parseAbPreviewState('{bad'), SyntaxError);
  assert.throws(() => parseAbPreviewState(JSON.stringify({ ...JSON.parse(json), version: 2 })), RangeError);
  assert.throws(() => parseAbPreviewState(JSON.stringify({
    ...JSON.parse(json),
    clips: [rawClips()[0], rawClips()[0]],
  })), RangeError);
  assert.throws(() => parseAbPreviewState(42), TypeError);
});

test('입력 검증: 필수 필드·중복·범위·타입 오류를 구분해 거부한다', () => {
  assert.throws(() => createAbPreviewState(), TypeError);
  assert.throws(() => createAbPreviewState({ clips: 'x' }), TypeError);
  assert.throws(() => createAbPreviewState({ clips: [null] }), TypeError);
  assert.throws(() => createAbPreviewState({ clips: [{ alignedStartMs: 0 }] }), TypeError);
  assert.throws(() => createAbPreviewState({ clips: [{ clipId: 'a', originalStartMs: 0, alignedStartMs: 0 }], activeSide: 'x' }), RangeError);
  assert.throws(() => createAbPreviewState({ clips: [{ clipId: 'a', originalStartMs: 0, alignedStartMs: 0 }], playheadMs: -5 }), RangeError);
  assert.throws(() => createAbPreviewState({ clips: [{ clipId: 'a', originalStartMs: -1, alignedStartMs: 0 }] }), RangeError);
  assert.throws(() => createAbPreviewState({ clips: [{ clipId: 'a', originalStartMs: 0, alignedStartMs: Infinity }] }), RangeError);
  assert.throws(() => createAbPreviewState({ clips: [{ clipId: 'a', originalStartMs: 0, alignedStartMs: 0, durationMs: -1 }] }), RangeError);
  assert.throws(() => createAbPreviewState({ clips: [{ clipId: 'a', originalStartMs: 0, alignedStartMs: 0, decision: 'maybe' }] }), RangeError);
  assert.throws(() => createAbPreviewState({ clips: [{ clipId: 'a', originalStartMs: 0, alignedStartMs: 0, trackId: 7 }] }), TypeError);
  assert.throws(() => createAbPreviewState({
    clips: [
      { clipId: 'dup', originalStartMs: 0, alignedStartMs: 0 },
      { clipId: 'dup', originalStartMs: 10, alignedStartMs: 20 },
    ],
  }), RangeError);
  assert.throws(() => normalizeAbPreviewState({ version: 1, activeSide: 'before', playheadMs: 0, clips: 'x' }), TypeError);
  assert.throws(() => normalizeAbPreviewState({ version: 2, activeSide: 'before', playheadMs: 0, clips: [] }), RangeError);
});

test('상태 전이는 원본을 변경하지 않고 항상 새 동결 상태를 반환한다', () => {
  const base = fresh();
  const snapshot = JSON.stringify(base);
  const next = rejectClip(toggleActiveSide(setPlayhead(base, 10)), 'c1');
  assert.notEqual(next, base);
  assert.equal(JSON.stringify(base), snapshot);
  assert.ok(Object.isFrozen(next) && Object.isFrozen(next.clips));
  assert.throws(() => { next.activeSide = 'before'; }, TypeError);
  assert.throws(() => { next.clips[0].decision = 'accepted'; }, TypeError);
});
