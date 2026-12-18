import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MODES, REASONS, STATE_VERSION, DEFAULT_OPTIONS,
  createState, normalizeState, classifySplit, splitAtPlayhead, undoSplit,
  serializeState, deserializeState, executeCommand, runRecipe,
} from '../src/modules/monta-timeline-split-at-playhead-batch-ui-prep.mjs';

const makeState = () => createState({
  playhead: 5,
  selectedClipIds: ['c1'],
  tracks: [
    { id: 'v1', clips: [
      { id: 'c1', start: 0, duration: 10, sourceStart: 2, name: 'A' },
      { id: 'c2', start: 12, duration: 4, sourceStart: 0 },
    ] },
    { id: 'v2', locked: true, clips: [{ id: 'c3', start: 0, duration: 10 }] },
    { id: 'a1', clips: [{ id: 'c4', start: 0, duration: 10, sourceStart: 1 }] },
  ],
});

test('classifySplit: 가능/불가 사유 분류', () => {
  const track = { id: 't', locked: false };
  const clip = { id: 'c', start: 2, duration: 6, sourceStart: 0 };
  assert.deepEqual(classifySplit(track, clip, 5), { canSplit: true, reason: null, leftDuration: 3, rightDuration: 3 });
  assert.equal(classifySplit({ ...track, locked: true }, clip, 5).reason, REASONS.LOCKED);
  assert.equal(classifySplit(track, { ...clip, locked: true }, 5).reason, REASONS.LOCKED);
  assert.equal(classifySplit(track, clip, 1).reason, REASONS.OUT_OF_RANGE);
  assert.equal(classifySplit(track, clip, 9).reason, REASONS.OUT_OF_RANGE);
  assert.equal(classifySplit(track, clip, 2).reason, REASONS.NEAR_BOUNDARY);
  assert.equal(classifySplit(track, clip, 8).reason, REASONS.NEAR_BOUNDARY);
  assert.equal(classifySplit(track, clip, 2.0000005, { boundaryEpsilon: 1e-6 }).reason, REASONS.NEAR_BOUNDARY);
  assert.equal(classifySplit(track, clip, 2.05, { minDuration: 0.1 }).reason, REASONS.TOO_SHORT);
  assert.equal(classifySplit(track, clip, 7.95, { minDuration: 0.1 }).reason, REASONS.TOO_SHORT);
  assert.equal(classifySplit(track, clip, 2.2, { minDuration: 0.1 }).canSplit, true);
});

test('선택 모드: 선택 클립만 분할, 오프셋 보존, 잠긴 트랙/비선택 skip', () => {
  const s = makeState();
  const res = splitAtPlayhead(s, { mode: MODES.SELECTED });
  const v1 = res.state.tracks.find((t) => t.id === 'v1');
  assert.equal(v1.clips.length, 3);
  const [left, right, c2] = v1.clips;
  assert.equal(left.id, 'c1');
  assert.equal(left.duration, 5);
  assert.equal(left.sourceStart, 2);
  assert.equal(right.id, 'c1__split');
  assert.equal(right.start, 5);
  assert.equal(right.duration, 5);
  assert.equal(right.sourceStart, 7); // 원본 오프셋 보존
  assert.equal(right.name, 'A');
  assert.deepEqual(c2, { id: 'c2', start: 12, duration: 4, sourceStart: 0 });
  assert.equal(res.applied.length, 1);
  assert.equal(res.applied[0].trackId, 'v1');
  assert.equal(res.applied[0].rightId, 'c1__split');
  assert.equal(res.skipped.length, 0);
  assert.equal(res.state.tracks.find((t) => t.id === 'a1').clips[0].id, 'c4');
});

test('전체 트랙 모드: 잠긴 트랙은 locked 사유로 건너뛰고 나머지 분할', () => {
  const res = splitAtPlayhead(makeState(), { mode: MODES.ALL, playhead: 5 });
  assert.equal(res.applied.length, 2);
  assert.deepEqual(res.applied.map((a) => a.clipId), ['c1', 'c4']);
  const a1 = res.state.tracks.find((t) => t.id === 'a1');
  assert.equal(a1.clips[0].sourceStart, 1);
  assert.equal(a1.clips[1].sourceStart, 6);
  assert.deepEqual(res.skipped, [
    { trackId: 'v1', clipId: 'c2', reason: REASONS.OUT_OF_RANGE },
    { trackId: 'v2', clipId: 'c3', reason: REASONS.LOCKED },
  ]);
  const short = splitAtPlayhead(makeState(), { mode: MODES.ALL, playhead: 9.95, minDuration: 0.1 });
  assert.ok(short.skipped.some((x) => x.reason === REASONS.TOO_SHORT));
});

test('되돌리기: 분할 이전 상태 완전 복원 (다중 분할 포함)', () => {
  const original = makeState();
  const first = splitAtPlayhead(original, { mode: MODES.ALL, playhead: 5 });
  assert.ok(first.undo && first.undo.version === STATE_VERSION);
  const restored = undoSplit(first.state, first.undo);
  assert.deepEqual(restored.tracks, original.tracks);
  assert.equal(restored.playhead, original.playhead);
  // 같은 트랙 2개 클립 연속 분할 후 역순 복원
  const multi = createState({ playhead: 5, tracks: [{ id: 't', clips: [
    { id: 'a', start: 0, duration: 10 }, { id: 'b', start: 10, duration: 10 },
  ] }] });
  const r1 = splitAtPlayhead(multi, { mode: MODES.ALL, playhead: 5 });
  const r2 = splitAtPlayhead(r1.state, { mode: MODES.ALL, playhead: 15 });
  assert.equal(r2.state.tracks[0].clips.length, 4);
  assert.deepEqual(undoSplit(r2.state, r2.undo).tracks[0].clips, r1.state.tracks[0].clips);
  assert.deepEqual(undoSplit(undoSplit(r2.state, r2.undo), r1.undo).tracks, multi.tracks);
});

test('직렬화 왕복과 손상 입력 거부', () => {
  const s = makeState();
  const json = serializeState(s);
  const round = deserializeState(json);
  assert.deepEqual(round, normalizeState(s));
  assert.equal(deserializeState('{not json'), null);
  assert.equal(deserializeState({ version: 99, tracks: [] }), null);
  assert.equal(deserializeState(null), null);
  assert.equal(deserializeState(JSON.stringify({ version: STATE_VERSION, tracks: [{ id: 't', clips: [{ id: 'c', start: -1, duration: 2 }] }] })), null);
});

test('잘못된 입력 거부', () => {
  assert.throws(() => normalizeState(null));
  assert.throws(() => normalizeState({ tracks: 'x' }));
  assert.throws(() => normalizeState({ playhead: -1 }));
  assert.throws(() => normalizeState({ tracks: [{ id: 't', clips: [{ id: 'c', start: 0, duration: 0 }] }] }), RangeError);
  assert.throws(() => normalizeState({ tracks: [{ id: 't', clips: [{ id: 'c', start: 0, duration: 1 }] }, { id: 't', clips: [] }] }), RangeError);
  assert.throws(() => normalizeState({ tracks: [{ id: 't', clips: [{ id: 'c', start: 0, duration: 1 }, { id: 'c', start: 2, duration: 1 }] }] }), RangeError);
  assert.throws(() => splitAtPlayhead(makeState(), { mode: 'bogus' }), RangeError);
  assert.throws(() => splitAtPlayhead(makeState(), { playhead: NaN }), RangeError);
  assert.throws(() => classifySplit({ id: 't' }, { id: 'c', start: 0, duration: 1 }, Infinity), RangeError);
  assert.throws(() => undoSplit(makeState(), null));
});

test('명령/레시피(AI·API 공용): 동일 연산 + 실행 취소 명령', () => {
  const s = makeState();
  const moved = executeCommand(s, { type: 'setPlayhead', playhead: 5 });
  const sel = executeCommand(moved.state, { type: 'setSelection', selectedClipIds: ['c1', 'c4'] });
  const split = executeCommand(sel.state, { type: 'splitAtPlayhead', mode: MODES.ALL, minDuration: 0.5 });
  assert.equal(split.applied.length, 2);
  assert.equal(split.state.tracks.find((t) => t.id === 'a1').clips.length, 2);
  const undone = executeCommand(split.state, { type: 'undoSplit', undo: split.undo });
  assert.deepEqual(undone.state.tracks, s.tracks);
  const recipe = runRecipe(s, [
    { type: 'setPlayhead', playhead: 5 },
    { type: 'splitAtPlayhead', mode: MODES.SELECTED, minDuration: 0.5 },
    { type: 'splitAtPlayhead', mode: MODES.SELECTED, minDuration: 0.5 },
  ]);
  assert.equal(recipe.state.tracks.find((t) => t.id === 'v1').clips.length, 3); // 재분할은 경계에서 스킵
  assert.ok(recipe.skipped.some((x) => x.reason === REASONS.NEAR_BOUNDARY));
  assert.ok(recipe.undo);
  assert.throws(() => executeCommand(s, { type: 'nope' }), RangeError);
  assert.throws(() => runRecipe(s, 'nope'));
  assert.equal(DEFAULT_OPTIONS.mode, 'selected');
});
