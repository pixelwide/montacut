import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRANSCRIPT_DEFAULT_POLICIES,
  TRANSCRIPT_MCP_TOOL_NAMES,
  TRANSCRIPT_MCP_TOOL_NAME,
  TRANSCRIPT_PLATFORM_BOUNDARY,
  TRANSCRIPT_REASONS,
  applyTranscriptDelete,
  buildTranscriptEditView,
  clearTranscriptSelection,
  createTranscriptEditState,
  createTranscriptSnapshot,
  deleteTranscriptTokens,
  deserializeTranscriptEditState,
  executeTranscriptEditCommand,
  getTranscriptPlatformAdapter,
  getTranscriptSelectionRanges,
  handleTranscriptMcpCall,
  mapTranscriptTokensToClips,
  normalizeTranscriptPolicies,
  planTranscriptDelete,
  restoreTranscriptDeletion,
  restoreTranscriptSnapshot,
  runTranscriptEditRecipe,
  selectTranscriptRange,
  selectTranscriptSentence,
  selectTranscriptToken,
  selectTranscriptTokens,
  serializeTranscriptEditState,
  setTranscriptPolicies,
  undoTranscriptDelete,
} from '../src/modules/transcript-text-edit-ripple-ui.mjs';

function makeBaseState(overrides = {}) {
  return createTranscriptEditState({
    duration: 4000,
    sentences: [
      {
        id: 's1',
        text: 'Hello world',
        words: [
          { id: 'w1', text: 'Hello', start: 0, end: 400 },
          { id: 'w2', text: 'world', start: 400, end: 1000 },
        ],
      },
      {
        id: 's2',
        text: 'Second sentence here',
        words: [
          { id: 'w3', text: 'Second', start: 1000, end: 1600 },
          { id: 'w4', text: 'sentence', start: 1600, end: 2200 },
          { id: 'w5', text: 'here', start: 2200, end: 3000 },
        ],
      },
      {
        id: 's3',
        text: 'Third',
        words: [{ id: 'w6', text: 'Third', start: 3000, end: 4000 }],
      },
    ],
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'c1', start: 0, end: 1000 },
          { id: 'c2', start: 1000, end: 3000 },
          { id: 'c3', start: 3000, end: 4000 },
        ],
      },
    ],
    subtitles: [
      { id: 'sub1', startMs: 300, endMs: 700, text: 'partial' },
      { id: 'sub2', startMs: 1200, endMs: 1800, text: 'after' },
      { id: 'sub3', startMs: 2000, endMs: 2600, text: 'inside' },
      { id: 'sub4', startMs: 2500, endMs: 3200, text: 'later' },
    ],
    markers: [
      { id: 'm1', time: 200, label: 'before' },
      { id: 'm2', time: 500, label: 'inside-w2' },
      { id: 'm3', time: 1500, label: 'before-w4' },
      { id: 'm4', time: 1800, label: 'inside-w4' },
      { id: 'm5', time: 3000, label: 'after' },
    ],
    keyframes: [
      { id: 'k1', clipId: 'c1', time: 200 },
      { id: 'k2', clipId: 'c2', time: 1200 },
      { id: 'k3', clipId: 'c2', time: 1800 },
      { id: 'k4', clipId: 'c3', time: 3500 },
      { id: 'k5', clipId: 'c2', time: 2500 },
    ],
    ...overrides,
  });
}

function ids(list) {
  return list.map((item) => item.id);
}

test('createTranscriptEditState: 문장/단어 토큰과 클립·동반 요소를 정규화한다', () => {
  const state = makeBaseState();
  assert.equal(state.version, 1);
  assert.equal(state.kind, 'transcript-text-edit-ripple');
  assert.equal(state.duration, 4000);
  assert.equal(state.tokens.length, 9);
  assert.equal(state.tokens.filter((t) => t.kind === 'sentence').length, 3);
  assert.equal(state.tokens.filter((t) => t.kind === 'word').length, 6);
  const s1 = state.tokens.find((t) => t.id === 's1');
  assert.deepEqual(s1, {
    id: 's1',
    kind: 'sentence',
    text: 'Hello world',
    start: 0,
    end: 1000,
    sentenceId: null,
  });
  const w2 = state.tokens.find((t) => t.id === 'w2');
  assert.equal(w2.sentenceId, 's1');
  assert.deepEqual(state.policies, { ...TRANSCRIPT_DEFAULT_POLICIES });
  assert.equal(state.tracks[0].clips[1].start, 1000);
  assert.equal(state.tracks[0].clips[1].end, 3000);
  assert.equal(state.subtitles[0].startMs, 300);
  assert.equal(state.subtitles[0].text, 'partial');
  assert.deepEqual(ids(state.markers), ['m1', 'm2', 'm3', 'm4', 'm5']);
  assert.deepEqual(ids(state.keyframes), ['k1', 'k2', 'k3', 'k5', 'k4']);
  assert.deepEqual(state.selectedTokenIds, []);
  assert.deepEqual(state.deletions, []);
  assert.equal(state.nextDeletionId, 1);
  assert.equal(state.revision, 0);
});

test('createTranscriptEditState: flat clips(trackId/duration)와 flat tokens 입력을 지원한다', () => {
  const state = createTranscriptEditState({
    clips: [
      { id: 'c1', trackId: 'v1', start: 0, duration: 1000 },
      { id: 'c2', trackId: 'v2', start: 1000, duration: 500, locked: true },
    ],
    tokens: [
      { id: 't1', kind: 'word', text: 'a', start: 0, end: 500 },
      { id: 't2', kind: 'word', text: 'b', start: 500, end: 1500 },
    ],
  });
  assert.equal(state.duration, 1500);
  assert.equal(state.tracks.length, 2);
  assert.equal(state.tracks[0].clips[0].end, 1000);
  assert.equal(state.tracks[1].clips[0].locked, true);
  assert.equal(state.tokens.length, 2);
});

test('createTranscriptEditState: 잘못된 토큰/정책/중복 id는 예외를 던진다', () => {
  assert.throws(
    () =>
      createTranscriptEditState({
        tokens: [
          { id: 't1', start: 0, end: 100 },
          { id: 't1', start: 100, end: 200 },
        ],
      }),
    (err) => err.code === 'INVALID_STATE',
  );
  assert.throws(
    () => createTranscriptEditState({ policies: { subtitles: 'nope' } }),
    (err) => err.code === 'INVALID_POLICY',
  );
  assert.throws(
    () =>
      createTranscriptEditState({
        tokens: [{ id: 't1', start: 0, end: 100 }],
        selectedTokenIds: ['missing'],
      }),
    (err) => err.code === 'UNKNOWN_TOKEN',
  );
  assert.throws(
    () => normalizeTranscriptPolicies({ markers: 'bad' }),
    (err) => err.code === 'INVALID_POLICY',
  );
});

test('mapTranscriptTokensToClips: 반열린 구간 겹침으로 토큰-클립을 매핑한다', () => {
  const state = makeBaseState();
  const mapped = mapTranscriptTokensToClips(state);
  const byId = new Map(mapped.map((row) => [row.tokenId, row]));
  assert.deepEqual(byId.get('w2').clipIds, ['c1']);
  assert.deepEqual(byId.get('w3').clipIds, ['c2']);
  assert.deepEqual(byId.get('s2').clipIds, ['c2']);
  assert.deepEqual(byId.get('s3').clipIds, ['c3']);
  const spanning = createTranscriptEditState({
    tokens: [{ id: 't1', text: 'span', start: 900, end: 1100 }],
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'c1', start: 0, end: 1000 },
          { id: 'c2', start: 1000, end: 2000 },
        ],
      },
    ],
  });
  const row = mapTranscriptTokensToClips(spanning)[0];
  assert.deepEqual(row.clipIds, ['c1', 'c2']);
  assert.deepEqual(row.clips.map((c) => [c.clipId, c.overlapStart, c.overlapEnd]), [
    ['c1', 900, 1000],
    ['c2', 1000, 1100],
  ]);
});

test('선택: 비연속 토큰 선택과 구간 병합', () => {
  let state = makeBaseState();
  state = selectTranscriptTokens(state, ['w5', 'w3']);
  assert.deepEqual(state.selectedTokenIds, ['w3', 'w5']);
  const ranges = getTranscriptSelectionRanges(state);
  assert.deepEqual(ranges, [
    { start: 1000, end: 1600, duration: 600 },
    { start: 2200, end: 3000, duration: 800 },
  ]);
});

test('선택: 연속 범위 선택과 add/remove/toggle 모드', () => {
  let state = makeBaseState();
  state = selectTranscriptRange(state, 'w2', 'w4');
  for (const id of ['w2', 'w3', 's2', 'w4']) {
    assert.ok(state.selectedTokenIds.includes(id), `${id} selected`);
  }
  assert.ok(!state.selectedTokenIds.includes('w1'));
  assert.ok(!state.selectedTokenIds.includes('w5'));
  const ranges = getTranscriptSelectionRanges(state);
  assert.deepEqual(ranges, [{ start: 400, end: 3000, duration: 2600 }]);

  state = selectTranscriptTokens(state, ['w6'], { mode: 'add' });
  assert.ok(state.selectedTokenIds.includes('w6'));
  state = selectTranscriptTokens(state, ['w3'], { mode: 'remove' });
  assert.ok(!state.selectedTokenIds.includes('w3'));
  state = selectTranscriptTokens(state, ['w1'], { mode: 'toggle' });
  assert.ok(state.selectedTokenIds.includes('w1'));
  state = selectTranscriptTokens(state, ['w1'], { mode: 'toggle' });
  assert.ok(!state.selectedTokenIds.includes('w1'));
  state = clearTranscriptSelection(state);
  assert.deepEqual(state.selectedTokenIds, []);
});

test('선택: 문장 선택은 문장 토큰과 하위 단어를 함께 선택/해제한다', () => {
  let state = makeBaseState();
  state = selectTranscriptSentence(state, 's2', true);
  assert.deepEqual(state.selectedTokenIds, ['w3', 's2', 'w4', 'w5']);
  state = selectTranscriptSentence(state, 's2', false);
  assert.deepEqual(state.selectedTokenIds, []);
  state = selectTranscriptToken(state, 'w2');
  assert.deepEqual(state.selectedTokenIds, ['w2']);
  state = selectTranscriptToken(state, 'w2');
  assert.deepEqual(state.selectedTokenIds, []);
});

test('planTranscriptDelete: 단일 선택 구간이 클립을 자르고 뒤 클립을 리플 이동한다', () => {
  let state = makeBaseState();
  state = selectTranscriptTokens(state, ['w2']);
  const plan = planTranscriptDelete(state);
  assert.equal(plan.ok, true);
  assert.equal(plan.status, 'ready');
  assert.deepEqual(plan.ranges, [{ start: 400, end: 1000, duration: 600 }]);
  assert.equal(plan.deletedDuration, 600);
  assert.equal(plan.afterDuration, 3400);
  assert.deepEqual(plan.deletedTokenIds, ['w2']);
  assert.equal(plan.removedText, 'world');

  const c1 = plan.clips.find((c) => c.clipId === 'c1');
  const c2 = plan.clips.find((c) => c.clipId === 'c2');
  const c3 = plan.clips.find((c) => c.clipId === 'c3');
  assert.equal(c1.action, 'trimmed');
  assert.deepEqual(c1.before, { start: 0, end: 1000 });
  assert.deepEqual(c1.after, [{ id: 'c1', trackId: 'v1', start: 0, end: 400 }]);
  assert.deepEqual(c1.cutRanges, [{ start: 400, end: 1000, duration: 600 }]);
  assert.equal(c1.rippleShift, 0);
  assert.equal(c2.action, 'shifted');
  assert.deepEqual(c2.after, [{ id: 'c2', trackId: 'v1', start: 400, end: 2400 }]);
  assert.equal(c2.rippleShift, -600);
  assert.equal(c3.action, 'shifted');
  assert.deepEqual(c3.after, [{ id: 'c3', trackId: 'v1', start: 2400, end: 3400 }]);
  assert.equal(c3.rippleShift, -600);

  assert.equal(plan.ripple.totalDeleted, 600);
  assert.deepEqual(
    plan.ripple.shifts.map((s) => [s.originalClipId, s.delta]),
    [
      ['c2', -600],
      ['c3', -600],
    ],
  );
  assert.deepEqual(
    plan.remainingFragments.map((f) => [f.clipId, f.originalClipId, f.start, f.end]),
    [['c1', 'c1', 0, 400]],
  );
});

test('planTranscriptDelete: 클립 중간 삭제는 남는 조각 2개로 분할한다', () => {
  let state = makeBaseState();
  state = selectTranscriptTokens(state, ['w4']);
  const plan = planTranscriptDelete(state);
  assert.equal(plan.ok, true);
  const c2 = plan.clips.find((c) => c.clipId === 'c2');
  const c3 = plan.clips.find((c) => c.clipId === 'c3');
  assert.equal(c2.action, 'split');
  assert.deepEqual(c2.after, [
    { id: 'c2', trackId: 'v1', start: 1000, end: 1600 },
    { id: 'c2~split', trackId: 'v1', start: 1600, end: 2400 },
  ]);
  assert.deepEqual(c2.cutRanges, [{ start: 1600, end: 2200, duration: 600 }]);
  assert.equal(c2.rippleShift, 0);
  assert.equal(c3.action, 'shifted');
  assert.deepEqual(c3.after, [{ id: 'c3', trackId: 'v1', start: 2400, end: 3400 }]);
  assert.equal(plan.remainingFragments.length, 2);
  assert.deepEqual(
    plan.remainingFragments.map((f) => f.clipId),
    ['c2', 'c2~split'],
  );
});

test('planTranscriptDelete: 비연속 선택은 구간 2개를 순차 리플 삭제한다', () => {
  let state = makeBaseState();
  state = selectTranscriptTokens(state, ['w3', 'w5']);
  const plan = planTranscriptDelete(state);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.ranges, [
    { start: 1000, end: 1600, duration: 600 },
    { start: 2200, end: 3000, duration: 800 },
  ]);
  assert.equal(plan.deletedDuration, 1400);
  assert.equal(plan.afterDuration, 2600);
  const c1 = plan.clips.find((c) => c.clipId === 'c1');
  const c2 = plan.clips.find((c) => c.clipId === 'c2');
  const c3 = plan.clips.find((c) => c.clipId === 'c3');
  assert.equal(c1.action, 'unchanged');
  assert.equal(c2.action, 'trimmed');
  assert.deepEqual(c2.after, [{ id: 'c2', trackId: 'v1', start: 1000, end: 1600 }]);
  assert.equal(c2.cutRanges.length, 2);
  assert.equal(c3.action, 'shifted');
  assert.deepEqual(c3.after, [{ id: 'c3', trackId: 'v1', start: 1600, end: 2600 }]);
  assert.equal(c3.rippleShift, -1400);
});

test('planTranscriptDelete: 선택 없음/토큰 없음은 차단 계획을 반환한다', () => {
  const empty = createTranscriptEditState({ tracks: [], tokens: [] });
  const noTokens = planTranscriptDelete(empty);
  assert.equal(noTokens.ok, false);
  assert.equal(noTokens.code, 'NO_TOKENS');
  assert.equal(noTokens.blockedReasons[0].message, TRANSCRIPT_REASONS.NO_TOKENS);

  const base = makeBaseState();
  const noSelection = planTranscriptDelete(base);
  assert.equal(noSelection.ok, false);
  assert.equal(noSelection.code, 'NO_SELECTION');
  assert.equal(noSelection.next, null);
});

test('planTranscriptDelete: 잠긴 트랙/클립은 차단 사유를 남기고 상태를 바꾸지 않는다', () => {
  const trackLocked = createTranscriptEditState({
    duration: 4000,
    tokens: [{ id: 't1', text: 'a', start: 400, end: 1000 }],
    tracks: [
      {
        id: 'v1',
        locked: true,
        clips: [
          { id: 'c1', start: 0, end: 1000 },
          { id: 'c2', start: 1000, end: 3000 },
        ],
      },
    ],
  });
  const selectedTrack = selectTranscriptTokens(trackLocked, ['t1']);
  const planTrack = planTranscriptDelete(selectedTrack);
  assert.equal(planTrack.ok, false);
  assert.equal(planTrack.code, 'LOCKED_TRACK');
  assert.ok(planTrack.blockedReasons.some((r) => r.code === 'LOCKED_TRACK' && r.trackId === 'v1'));
  const appliedTrack = applyTranscriptDelete(selectedTrack);
  assert.equal(appliedTrack.ok, false);
  assert.equal(appliedTrack.state, selectedTrack);

  const clipLocked = makeBaseState({
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'c1', start: 0, end: 1000 },
          { id: 'c2', start: 1000, end: 3000, locked: true },
          { id: 'c3', start: 3000, end: 4000 },
        ],
      },
    ],
  });
  const selectedClip = selectTranscriptTokens(clipLocked, ['w4']);
  const planClip = planTranscriptDelete(selectedClip);
  assert.equal(planClip.ok, false);
  assert.equal(planClip.code, 'LOCKED_CLIP');
  assert.ok(planClip.blockedReasons.some((r) => r.code === 'LOCKED_CLIP' && r.clipId === 'c2'));

  // 뒤 클립이 잠겨 리플 이동이 막히는 경우도 차단한다.
  const rippleLocked = makeBaseState({
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'c1', start: 0, end: 1000 },
          { id: 'c2', start: 1000, end: 3000 },
          { id: 'c3', start: 3000, end: 4000, locked: true },
        ],
      },
    ],
  });
  const selectedRipple = selectTranscriptTokens(rippleLocked, ['w2']);
  const planRipple = planTranscriptDelete(selectedRipple);
  assert.equal(planRipple.ok, false);
  assert.equal(planRipple.code, 'LOCKED_CLIP');
  assert.ok(planRipple.blockedReasons.some((r) => r.clipId === 'c3'));
});

test('planTranscriptDelete: lockedPolicy=skip은 잠긴 클립을 유지하고 나머지를 리플 삭제한다', () => {
  const state = makeBaseState({
    policies: { lockedPolicy: 'skip' },
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'c1', start: 0, end: 1000 },
          { id: 'c2', start: 1000, end: 3000, locked: true },
          { id: 'c3', start: 3000, end: 4000 },
        ],
      },
    ],
  });
  const selected = selectTranscriptTokens(state, ['w4']);
  const plan = planTranscriptDelete(selected);
  assert.equal(plan.ok, true);
  const c2 = plan.clips.find((c) => c.clipId === 'c2');
  const c3 = plan.clips.find((c) => c.clipId === 'c3');
  assert.equal(c2.action, 'locked-skipped');
  assert.deepEqual(c2.after, [{ id: 'c2', trackId: 'v1', start: 1000, end: 3000 }]);
  assert.equal(c3.action, 'shifted');
  assert.deepEqual(c3.after, [{ id: 'c3', trackId: 'v1', start: 2400, end: 3400 }]);
  assert.equal(plan.skippedLocks.length, 1);
});

test('planTranscriptDelete: 기본 정책은 자막 trim, 마커 remove, 키프레임 ripple로 동반 이동/제거한다', () => {
  let state = makeBaseState();
  state = selectTranscriptTokens(state, ['w4']);
  const plan = planTranscriptDelete(state);
  assert.equal(plan.ok, true);

  const subs = plan.companions.subtitles;
  assert.equal(subs.policy, 'trim');
  const subById = new Map(subs.items.map((s) => [s.id, s]));
  assert.deepEqual(
    [subById.get('sub1').startMs, subById.get('sub1').endMs],
    [300, 700],
  );
  assert.deepEqual(
    [subById.get('sub2').startMs, subById.get('sub2').endMs],
    [1200, 1600],
  );
  assert.deepEqual(
    [subById.get('sub3').startMs, subById.get('sub3').endMs],
    [1600, 2000],
  );
  assert.deepEqual(
    [subById.get('sub4').startMs, subById.get('sub4').endMs],
    [1900, 2600],
  );
  assert.deepEqual(ids(subs.changes.trimmed), ['sub2', 'sub3']);
  assert.deepEqual(ids(subs.changes.shifted), ['sub4']);

  const markers = plan.companions.markers;
  assert.equal(markers.policy, 'remove');
  const markerById = new Map(markers.items.map((m) => [m.id, m]));
  assert.equal(markerById.get('m4'), undefined);
  assert.equal(markerById.get('m5').time, 2400);
  assert.equal(markerById.get('m1').time, 200);
  assert.equal(markerById.get('m3').time, 1500);
  assert.deepEqual(ids(markers.changes.removed), ['m4']);
  assert.deepEqual(ids(markers.changes.moved), ['m5']);

  const kfs = plan.companions.keyframes;
  assert.equal(kfs.policy, 'ripple');
  const kfById = new Map(kfs.items.map((k) => [k.id, k]));
  assert.equal(kfById.get('k3'), undefined);
  assert.equal(kfById.get('k4').time, 2900);
  assert.equal(kfById.get('k4').clipId, 'c3');
  assert.equal(kfById.get('k5').time, 1900);
  assert.equal(kfById.get('k5').clipId, 'c2~split');
  assert.equal(kfById.get('k2').time, 1200);
  assert.equal(kfById.get('k2').clipId, 'c2');
  assert.deepEqual(ids(kfs.changes.removed), ['k3']);
});

test('동반 정책: 자막 remove/keep과 span 분할', () => {
  const base = makeBaseState({
    subtitles: [
      { id: 'subA', startMs: 300, endMs: 700, text: 'overlap' },
      { id: 'subB', startMs: 1200, endMs: 1800, text: 'after' },
      { id: 'subSpan', startMs: 1400, endMs: 2400, text: 'span' },
    ],
  });
  const selected = selectTranscriptTokens(base, ['w4']); // [1600,2200)
  const trimPlan = planTranscriptDelete(selected);
  const spanFragments = trimPlan.companions.subtitles.items.filter(
    (s) => s.id === 'subSpan' || s.id.startsWith('subSpan~split'),
  );
  assert.deepEqual(
    spanFragments.map((s) => [s.id, s.startMs, s.endMs]),
    [
      ['subSpan', 1400, 1600],
      ['subSpan~split', 1600, 1800],
    ],
  );
  assert.equal(trimPlan.companions.subtitles.changes.split.length, 1);

  const removeState = setTranscriptPolicies(base, { subtitles: 'remove' });
  const removePlan = planTranscriptDelete(selectTranscriptTokens(removeState, ['w2']));
  const removeIds = ids(removePlan.companions.subtitles.items);
  assert.ok(!removeIds.includes('subA'));
  assert.ok(removeIds.includes('subB'));
  const subB = removePlan.companions.subtitles.items.find((s) => s.id === 'subB');
  assert.deepEqual([subB.startMs, subB.endMs], [600, 1200]);
  assert.ok(removePlan.companions.subtitles.changes.removed.some((r) => r.id === 'subA'));

  const keepState = setTranscriptPolicies(base, { subtitles: 'keep', markers: 'keep', keyframes: 'keep' });
  const keepPlan = planTranscriptDelete(selectTranscriptTokens(keepState, ['w2']));
  assert.deepEqual(keepPlan.companions.subtitles.items, base.subtitles);
  assert.deepEqual(keepPlan.companions.markers.items, base.markers);
  assert.deepEqual(keepPlan.companions.keyframes.items, base.keyframes);
});

test('동반 정책: 마커 clamp와 키프레임 clamp/제거 클립 처리', () => {
  const state = makeBaseState({
    policies: { markers: 'clamp', keyframes: 'clamp' },
  });
  const selected = selectTranscriptTokens(state, ['w2']); // [400,1000)
  const plan = planTranscriptDelete(selected);
  const markers = new Map(plan.companions.markers.items.map((m) => [m.id, m]));
  assert.equal(markers.get('m2').time, 400); // 삭제 구간 안 -> 삭제 시작으로 클램프
  assert.equal(markers.get('m3').time, 900); // 뒤 -> 리플 이동
  assert.equal(markers.get('m1').time, 200);
  assert.equal(plan.companions.markers.changes.removed.length, 0);

  // c2 전체가 삭제되면 그 클립의 키프레임은 제거된다.
  const removeClip = planTranscriptDelete(selectTranscriptTokens(state, ['s2']));
  const kfIds = ids(removeClip.companions.keyframes.items);
  assert.ok(!kfIds.includes('k2'));
  assert.ok(!kfIds.includes('k3'));
  assert.ok(!kfIds.includes('k5'));
  assert.ok(kfIds.includes('k1'));
  assert.ok(kfIds.includes('k4'));
  assert.equal(removeClip.clips.find((c) => c.clipId === 'c2').action, 'removed');
});

test('applyTranscriptDelete: 토큰·클립·동반 요소를 갱신하고 삭제 기록/스냅샷을 남긴다', () => {
  const base = makeBaseState();
  const selected = selectTranscriptTokens(base, ['w2']);
  const result = applyTranscriptDelete(selected);
  assert.equal(result.ok, true);
  const { state, plan, deletion } = result;
  assert.equal(plan.ok, true);
  assert.equal(state.duration, 3400);
  assert.equal(state.revision, 2); // select(+1) + delete(+1)
  assert.deepEqual(state.selectedTokenIds, []);
  assert.ok(!state.tokens.some((t) => t.id === 'w2'));
  const s1 = state.tokens.find((t) => t.id === 's1');
  assert.deepEqual([s1.start, s1.end], [0, 400]);
  const w3 = state.tokens.find((t) => t.id === 'w3');
  assert.deepEqual([w3.start, w3.end], [400, 1000]);
  const c1 = state.tracks[0].clips.find((c) => c.id === 'c1');
  const c2 = state.tracks[0].clips.find((c) => c.id === 'c2');
  const c3 = state.tracks[0].clips.find((c) => c.id === 'c3');
  assert.deepEqual([c1.start, c1.end], [0, 400]);
  assert.deepEqual([c2.start, c2.end], [400, 2400]);
  assert.deepEqual([c3.start, c3.end], [2400, 3400]);
  assert.equal(state.subtitles.find((s) => s.id === 'sub1').endMs, 400);
  assert.ok(!state.markers.some((m) => m.id === 'm2'));
  assert.equal(state.markers.find((m) => m.id === 'm3').time, 900);
  assert.equal(state.keyframes.find((k) => k.id === 'k2').time, 600);
  assert.equal(state.keyframes.find((k) => k.id === 'k3').time, 1200);
  assert.equal(state.keyframes.find((k) => k.id === 'k5').time, 1900);
  assert.equal(state.keyframes.find((k) => k.id === 'k4').time, 2900);

  assert.equal(deletion.id, 'del-1');
  assert.deepEqual(deletion.tokenIds, ['w2']);
  assert.equal(deletion.removedText, 'world');
  assert.equal(deletion.deletedDuration, 600);
  assert.deepEqual(deletion.ranges, [{ start: 400, end: 1000, duration: 600 }]);
  assert.equal(deletion.snapshot.tokens.length, 9);
  assert.equal(deletion.snapshot.tracks[0].clips[0].end, 1000);
  assert.equal(state.deletions.length, 1);
  assert.equal(state.nextDeletionId, 2);
});

test('deleteTranscriptTokens: 선택 없이 토큰 id 목록으로 직접 삭제한다', () => {
  const base = makeBaseState();
  const result = deleteTranscriptTokens(base, ['w3', 'w5']);
  assert.equal(result.ok, true);
  assert.equal(result.deletion.deletedDuration, 1400);
  assert.deepEqual(result.deletion.tokenIds.sort(), ['w3', 'w5']);
});

test('undoTranscriptDelete: 마지막 삭제를 스냅샷으로 복원하고 기록을 제거한다', () => {
  const base = makeBaseState();
  const deleted = applyTranscriptDelete(selectTranscriptTokens(base, ['w2'])).state;
  const undone = undoTranscriptDelete(deleted);
  assert.equal(undone.ok, true);
  assert.equal(undone.restored.id, 'del-1');
  const restored = undone.state;
  assert.equal(restored.tokens.length, 9);
  assert.ok(restored.tokens.some((t) => t.id === 'w2'));
  assert.deepEqual(restored.tracks[0].clips.map((c) => [c.id, c.start, c.end]), [
    ['c1', 0, 1000],
    ['c2', 1000, 3000],
    ['c3', 3000, 4000],
  ]);
  assert.equal(restored.subtitles.find((s) => s.id === 'sub1').endMs, 700);
  assert.equal(restored.markers.find((m) => m.id === 'm2').time, 500);
  assert.equal(restored.keyframes.find((k) => k.id === 'k2').time, 1200);
  assert.equal(restored.duration, 4000);
  assert.deepEqual(restored.deletions, []);
  assert.equal(restored.nextDeletionId, 1);
  assert.equal(restored.revision, deleted.revision + 1);

  const nothing = undoTranscriptDelete(base);
  assert.equal(nothing.ok, false);
  assert.equal(nothing.reason, 'NOTHING_TO_UNDO');
  assert.equal(nothing.state, base);
});

test('restoreTranscriptDeletion: 삭제 목록에서 이전 삭제를 개별 복원하면 이후 삭제를 재적용한다', () => {
  const base = makeBaseState();
  const afterA = applyTranscriptDelete(selectTranscriptTokens(base, ['w2'])).state;
  const w3Now = afterA.tokens.find((t) => t.id === 'w3');
  assert.deepEqual([w3Now.start, w3Now.end], [400, 1000]);
  const afterB = applyTranscriptDelete(selectTranscriptTokens(afterA, ['w3'])).state;
  assert.deepEqual(afterB.deletions.map((d) => d.id), ['del-1', 'del-2']);
  assert.ok(!afterB.tokens.some((t) => t.id === 'w2'));
  assert.ok(!afterB.tokens.some((t) => t.id === 'w3'));

  const restoreA = restoreTranscriptDeletion(afterB, 'del-1');
  assert.equal(restoreA.ok, true);
  const stateA = restoreA.state;
  // del-1(w2)은 복원되고, 이후 del-2(w3)는 원래 토큰 시점 기준으로 재적용된다.
  assert.ok(stateA.tokens.some((t) => t.id === 'w2'));
  assert.ok(!stateA.tokens.some((t) => t.id === 'w3'));
  assert.equal(stateA.deletions.length, 1);
  assert.deepEqual(stateA.deletions[0].tokenIds, ['w3']);
  assert.deepEqual(
    stateA.tracks[0].clips.map((c) => [c.id, c.start, c.end]),
    [
      ['c1', 0, 1000],
      ['c2', 1000, 2400],
      ['c3', 2400, 3400],
    ],
  );

  const restoreLast = restoreTranscriptDeletion(afterB, 'del-2');
  assert.equal(restoreLast.ok, true);
  const stateB = restoreLast.state;
  assert.ok(!stateB.tokens.some((t) => t.id === 'w2'));
  assert.ok(stateB.tokens.some((t) => t.id === 'w3'));
  assert.deepEqual(stateB.tokens.find((t) => t.id === 'w3').start, 400);
  assert.deepEqual(stateB.deletions.map((d) => d.id), ['del-1']);
  assert.deepEqual(
    stateB.tracks[0].clips.map((c) => [c.id, c.start, c.end]),
    [
      ['c1', 0, 400],
      ['c2', 400, 2400],
      ['c3', 2400, 3400],
    ],
  );

  const missing = restoreTranscriptDeletion(afterB, 'nope');
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'DELETION_NOT_FOUND');
  assert.equal(missing.state, afterB);
});

test('createTranscriptSnapshot/restoreTranscriptSnapshot: 코어 상태 스냅샷 왕복', () => {
  const base = makeBaseState();
  const snapshot = createTranscriptSnapshot(base);
  const deleted = applyTranscriptDelete(selectTranscriptTokens(base, ['w2'])).state;
  const restored = restoreTranscriptSnapshot(deleted, snapshot);
  assert.equal(restored.tokens.length, 9);
  assert.equal(restored.duration, 4000);
  assert.deepEqual(restored.tracks[0].clips.map((c) => [c.start, c.end]), [
    [0, 1000],
    [1000, 3000],
    [3000, 4000],
  ]);
  assert.equal(restored.deletions.length, 1);
});

test('serialize/deserialize: 삭제 기록과 스냅샷을 포함해 왕복한다', () => {
  const base = makeBaseState();
  const deleted = applyTranscriptDelete(selectTranscriptTokens(base, ['w2'])).state;
  const text = serializeTranscriptEditState(deleted);
  const parsed = deserializeTranscriptEditState(text);
  assert.ok(parsed);
  assert.deepEqual(parsed, deleted);
  assert.equal(deserializeTranscriptEditState('{bad json'), null);
  assert.equal(deserializeTranscriptEditState({ policies: { markers: 'bad' } }), null);
});

test('runTranscriptEditRecipe: 선택→삭제→되돌리기를 레시피로 실행한다', () => {
  const base = makeBaseState();
  const recipe = {
    steps: [
      { op: 'selectTokens', tokenIds: ['w2'] },
      { op: 'deleteSelection' },
      { op: 'undoDelete' },
    ],
  };
  const run = runTranscriptEditRecipe(base, recipe);
  assert.equal(run.ok, true);
  assert.equal(run.results.length, 3);
  assert.equal(run.state.tokens.length, 9);
  assert.deepEqual(run.state.deletions, []);

  const asJson = runTranscriptEditRecipe(base, JSON.stringify([
    { op: 'selectRange', from: 'w2', to: 'w4' },
    { op: 'planDelete' },
    { op: 'deleteSelection' },
  ]));
  assert.equal(asJson.ok, true);
  assert.equal(asJson.results[1].result.ok, true);
  assert.equal(asJson.state.deletions.length, 1);
  assert.equal(asJson.state.deletions[0].deletedDuration, 2600);

  const invalid = runTranscriptEditRecipe(base, { nope: true });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, 'INVALID_RECIPE');
});

test('runTranscriptEditRecipe: 잠긴 클립 차단 시 실패 지점과 사유를 반환한다', () => {
  const locked = makeBaseState({
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'c1', start: 0, end: 1000 },
          { id: 'c2', start: 1000, end: 3000, locked: true },
          { id: 'c3', start: 3000, end: 4000 },
        ],
      },
    ],
  });
  const run = runTranscriptEditRecipe(locked, [
    { op: 'selectTokens', tokenIds: ['w4'] },
    { op: 'deleteSelection' },
    { op: 'clearSelection' },
  ]);
  assert.equal(run.ok, false);
  assert.equal(run.reason, 'LOCKED_CLIP');
  assert.equal(run.failedStepIndex, 1);
  assert.deepEqual(run.state.selectedTokenIds, ['w4']);
  assert.equal(run.state.deletions.length, 0);
});

test('executeTranscriptEditCommand: 명령 디스패처와 직렬화/정책 명령', () => {
  let state = makeBaseState();
  let res = executeTranscriptEditCommand(state, {
    type: 'selectTokens',
    tokenIds: ['w2', 'w5'],
  });
  assert.equal(res.ok, true);
  state = res.state;
  assert.deepEqual(state.selectedTokenIds, ['w2', 'w5']);

  res = executeTranscriptEditCommand(state, {
    type: 'setPolicies',
    patch: { markers: 'clamp', keyframes: 'keep' },
  });
  assert.equal(res.ok, true);
  state = res.state;
  assert.equal(state.policies.markers, 'clamp');
  assert.equal(state.policies.keyframes, 'keep');

  res = executeTranscriptEditCommand(state, { type: 'planDelete' });
  assert.equal(res.result.ok, true);

  res = executeTranscriptEditCommand(state, { type: 'deleteSelection' });
  assert.equal(res.ok, true);
  state = res.state;
  const deletionId = state.deletions[0].id;

  res = executeTranscriptEditCommand(state, { type: 'serialize' });
  assert.equal(typeof res.result, 'string');
  res = executeTranscriptEditCommand(baseStateForCommand(), {
    type: 'deserialize',
    json: res.result,
  });
  assert.equal(res.ok, true);
  assert.equal(res.state.deletions.length, 1);

  res = executeTranscriptEditCommand(state, { type: 'restoreDeletion', deletionId });
  assert.equal(res.ok, true);
  assert.equal(res.state.deletions.length, 0);

  res = executeTranscriptEditCommand(state, { type: 'nope' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'UNKNOWN_COMMAND');
});

function baseStateForCommand() {
  return makeBaseState();
}

test('handleTranscriptMcpCall: MCP 도구 이름으로 같은 상태 전이를 호출한다', () => {
  let state = makeBaseState();
  assert.ok(TRANSCRIPT_MCP_TOOL_NAMES.includes('transcript.delete_selection'));
  assert.equal(TRANSCRIPT_MCP_TOOL_NAME, 'monta.transcript_text_edit_ripple');

  let res = handleTranscriptMcpCall(state, {
    name: 'transcript.select_range',
    arguments: { from: 'w3', to: 'w5' },
  });
  assert.equal(res.ok, true);
  state = res.state;
  assert.ok(state.selectedTokenIds.includes('w4'));

  res = handleTranscriptMcpCall(state, { name: 'transcript.plan_delete', arguments: {} });
  assert.equal(res.result.ok, true);
  assert.equal(res.result.deletedDuration, 2000);

  res = handleTranscriptMcpCall(state, { name: 'transcript.delete_selection', arguments: {} });
  assert.equal(res.ok, true);
  state = res.state;
  const deletionId = state.deletions[0].id;
  assert.equal(state.deletions.length, 1);

  res = handleTranscriptMcpCall(state, { name: 'transcript.get_view', arguments: {} });
  assert.equal(res.ok, true);
  assert.equal(res.result.deletionRows.length, 1);
  assert.equal(res.result.iconActions[0].id, 'delete');

  res = handleTranscriptMcpCall(state, {
    name: 'transcript.restore_deletion',
    arguments: { deletionId },
  });
  assert.equal(res.ok, true);
  assert.equal(res.state.deletions.length, 0);

  res = handleTranscriptMcpCall(res.state, {
    name: 'transcript.command',
    arguments: { command: { type: 'selectTokens', tokenIds: ['w1'] } },
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.state.selectedTokenIds, ['w1']);

  res = handleTranscriptMcpCall(state, { name: 'unknown.tool', arguments: {} });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'UNKNOWN_COMMAND');
});

test('buildTranscriptEditView: 아이콘 중심 액션/정책/삭제 목록 뷰를 만든다', () => {
  let state = makeBaseState();
  let view = buildTranscriptEditView(state);
  assert.equal(view.tokenRows.length, 9);
  assert.equal(view.tokenRows.find((r) => r.tokenId === 'w2').clipIds[0], 'c1');
  assert.equal(view.iconActions.find((a) => a.id === 'delete').enabled, false);
  assert.equal(view.summary.statusIcon, 'circle');
  assert.equal(view.selection.active, false);

  state = selectTranscriptTokens(state, ['w2']);
  view = buildTranscriptEditView(state);
  assert.equal(view.selection.active, true);
  assert.equal(view.selection.duration, 600);
  assert.equal(view.iconActions.find((a) => a.id === 'delete').enabled, true);
  assert.equal(view.summary.statusIcon, 'check');
  assert.equal(view.plan.ok, true);

  state = applyTranscriptDelete(state).state;
  view = buildTranscriptEditView(state);
  assert.equal(view.deletionRows.length, 1);
  assert.equal(view.deletionRows[0].icon, 'rotate-ccw');
  assert.equal(view.deletionRows[0].text, 'world');
  assert.equal(view.iconActions.find((a) => a.id === 'undo').enabled, true);
  assert.equal(view.summary.totalDeletedDuration, 600);
  assert.deepEqual(
    view.policyIcons.map((p) => [p.id, p.icon, p.value]),
    [
      ['subtitles', 'captions', 'trim'],
      ['markers', 'flag', 'remove'],
      ['keyframes', 'diamond', 'ripple'],
      ['lockedPolicy', 'lock', 'reject'],
    ],
  );

  const locked = makeBaseState({
    tracks: [
      {
        id: 'v1',
        locked: true,
        clips: [{ id: 'c1', start: 0, end: 1000 }],
      },
    ],
  });
  const lockedView = buildTranscriptEditView(selectTranscriptTokens(locked, ['w2']));
  assert.equal(lockedView.iconActions.find((a) => a.id === 'delete').enabled, false);
  assert.equal(lockedView.summary.blockedReason, 'LOCKED_TRACK');
  assert.equal(lockedView.summary.statusIcon, 'alert-triangle');
});

test('플랫폼 경계: 맥 단축키 라벨은 한곳에 모으고 비맥은 null을 반환한다', () => {
  assert.equal(TRANSCRIPT_PLATFORM_BOUNDARY.primary, 'mac');
  assert.ok(TRANSCRIPT_PLATFORM_BOUNDARY.macOnly.includes('shortcutLabels'));
  assert.deepEqual(getTranscriptPlatformAdapter('mac'), {
    platform: 'mac',
    labels: {
      delete: '⌫',
      undo: '⌘Z',
      restore: '⇧⌘Z',
      rangeSelect: '⇧클릭',
    },
  });
  assert.equal(getTranscriptPlatformAdapter('darwin').platform, 'mac');
  assert.equal(getTranscriptPlatformAdapter('win32'), null);
  assert.equal(getTranscriptPlatformAdapter('linux'), null);
});

test('입력 상태 불변: plan/apply가 원본 상태를 변경하지 않는다', () => {
  const base = makeBaseState();
  const snapshot = JSON.stringify(base);
  const selected = selectTranscriptTokens(base, ['w4']);
  const selectedSnapshot = JSON.stringify(selected);
  const plan = planTranscriptDelete(selected);
  assert.equal(JSON.stringify(base), snapshot);
  assert.equal(JSON.stringify(selected), selectedSnapshot);
  assert.ok(plan.ok);
  const applied = applyTranscriptDelete(selected);
  assert.equal(applied.ok, true);
  assert.equal(JSON.stringify(base), snapshot);
  assert.equal(JSON.stringify(selected), selectedSnapshot);
});
