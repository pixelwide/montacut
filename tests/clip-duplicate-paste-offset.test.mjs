import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLIP_PLACEMENT_VERSION,
  PASTE_FAILURE_CODES,
  PASTE_FAILURE_INFO,
  CLIP_PLACEMENT_OPS,
  normalizeClipTimeline,
  getPasteFailureInfo,
  duplicateClipOnTrack,
  createClipClipboard,
  pasteClipsAtPlayhead,
  serializeClipPlacementClipboard,
  deserializeClipPlacementClipboard,
  executeClipPlacementCommand,
  runClipPlacementRecipe,
} from '../src/modules/clip-duplicate-paste-offset.mjs';

const deepFreeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
};

const track = (id, clips = [], extra = {}) => ({ id, clips, ...extra });
const clip = (id, start, duration, extra = {}) => ({ id, start, duration, ...extra });
const baseTimeline = () => ({
  tracks: [
    track('v1', [
      clip('a', 0, 4, { assetId: 'asset-a', name: 'A' }),
      clip('b', 10, 4, { assetId: 'asset-b', name: 'B' }),
    ]),
    track('v2', []),
    track('locked', [], { locked: true }),
    track('hidden', [], { hidden: true }),
  ],
});

test('상수와 실패 사유 아이콘/툴팁 정보', () => {
  assert.equal(CLIP_PLACEMENT_VERSION, 1);
  assert.deepEqual(CLIP_PLACEMENT_OPS, ['clip.duplicate', 'clip.copy', 'clip.paste']);
  assert.equal(PASTE_FAILURE_CODES.OVERLAP, 'OVERLAP');
  assert.equal(PASTE_FAILURE_CODES.TRACK_LOCKED, 'TRACK_LOCKED');
  assert.equal(PASTE_FAILURE_CODES.OUT_OF_RANGE, 'OUT_OF_RANGE');
  for (const code of Object.values(PASTE_FAILURE_CODES)) {
    const info = getPasteFailureInfo(code);
    assert.equal(info.code, code);
    assert.equal(typeof info.icon, 'string');
    assert.ok(info.icon.length > 0);
    assert.equal(typeof info.tooltip, 'string');
    assert.ok(info.tooltip.length > 0);
    assert.equal(PASTE_FAILURE_INFO[code].icon, info.icon);
  }
  assert.deepEqual(getPasteFailureInfo('UNKNOWN'), { code: 'UNKNOWN', icon: 'alert', tooltip: '실패' });
});

test('같은 트랙 복제: 원본 뒤 빈 구간 우선 배치 + 원본 불변 + undo 정보', () => {
  const timeline = deepFreeze(baseTimeline());
  const snapshot = JSON.parse(JSON.stringify(timeline));
  const result = duplicateClipOnTrack(timeline, 'a');

  assert.equal(result.ok, true);
  assert.equal(result.version, CLIP_PLACEMENT_VERSION);
  assert.equal(result.added.length, 1);
  assert.equal(result.added[0].id, 'a-copy');
  assert.equal(result.added[0].start, 4, 'b 앞의 빈 구간(4~10)에 우선 배치');
  assert.equal(result.added[0].duration, 4);
  assert.equal(result.added[0].trackId, 'v1');
  assert.equal(result.added[0].assetId, 'asset-a');
  assert.equal(result.placements[0].pushed, false);
  assert.deepEqual(result.undo, {
    type: 'remove-clips',
    clipIds: ['a-copy'],
    restoreSelectionId: 'a',
  });

  const v1 = result.timeline.tracks.find((t) => t.id === 'v1');
  assert.equal(v1.clips.length, 3);
  assert.deepEqual(v1.clips.find((c) => c.id === 'a-copy'), {
    id: 'a-copy', start: 4, duration: 4, assetId: 'asset-a', name: 'A',
  });
  assert.deepEqual(timeline, snapshot, '입력 타임라인 불변');
});

test('같은 트랙 복제: 겹치면 다음 빈 구간으로 밀기', () => {
  const timeline = deepFreeze({
    tracks: [track('v1', [clip('a', 0, 5), clip('b', 6, 4)])],
  });
  const result = duplicateClipOnTrack(timeline, 'a');
  assert.equal(result.ok, true);
  assert.equal(result.added[0].start, 10, 'b(6~10)와 겹쳐 b 끝으로 밀림');
  assert.equal(result.placements[0].desiredStart, 5);
  assert.equal(result.placements[0].pushed, true);
});

test('같은 트랙 복제: 간격 유지 옵션 keepGap true/false 및 count', () => {
  const timeline = deepFreeze({
    tracks: [track('v1', [clip('a', 0, 5), clip('b', 6, 4)])],
  });

  const keep = duplicateClipOnTrack(timeline, 'a', { gap: 2, keepGap: true });
  assert.equal(keep.ok, true);
  assert.equal(keep.added[0].start, 12, '밀릴 때도 b 끝 + gap(2) 유지');

  const pack = duplicateClipOnTrack(timeline, 'a', { gap: 2, keepGap: false });
  assert.equal(pack.ok, true);
  assert.equal(pack.added[0].start, 10, 'keepGap false면 b 끝에 바로 붙음');

  const multi = duplicateClipOnTrack({ tracks: [track('v1', [clip('a', 0, 5)])] }, 'a', { gap: 1, count: 2 });
  assert.equal(multi.ok, true);
  assert.deepEqual(multi.added.map((c) => [c.id, c.start, c.duration]), [
    ['a-copy', 6, 5],
    ['a-copy-2', 12, 5],
  ]);
  assert.equal(multi.placements.every((p) => p.pushed === false), true);
});

test('같은 트랙 복제: 잠금/숨김/없는 클립/잘못된 입력/범위 초과 방어', () => {
  const locked = { tracks: [track('v1', [clip('a', 0, 4)], { locked: true })] };
  assert.equal(duplicateClipOnTrack(locked, 'a').code, 'TRACK_LOCKED');
  assert.equal(duplicateClipOnTrack(locked, 'a').info.icon, 'lock');

  const hidden = { tracks: [track('v1', [clip('a', 0, 4)], { hidden: true })] };
  assert.equal(duplicateClipOnTrack(hidden, 'a').code, 'TRACK_HIDDEN');

  assert.equal(duplicateClipOnTrack(baseTimeline(), 'nope').code, 'CLIP_NOT_FOUND');
  assert.equal(duplicateClipOnTrack({ tracks: [track('v1', [clip('a', 0, -2)])] }, 'a').code, 'INVALID_INPUT');
  assert.equal(duplicateClipOnTrack({ tracks: [track('v1', [clip('a', 0, NaN)])] }, 'a').code, 'INVALID_INPUT');
  assert.equal(duplicateClipOnTrack(baseTimeline(), null).code, 'INVALID_INPUT');

  for (const badOptions of [
    { gap: -1 }, { gap: NaN }, { keepGap: 'yes' }, { count: 0 }, { count: 1.5 }, { count: 51 }, { maxDuration: -1 },
  ]) {
    const res = duplicateClipOnTrack(baseTimeline(), 'a', badOptions);
    assert.equal(res.ok, false);
    assert.equal(res.code, 'INVALID_INPUT');
  }

  const bounded = { maxDuration: 12, tracks: [track('v1', [clip('a', 0, 5), clip('b', 6, 4)])] };
  const out = duplicateClipOnTrack(bounded, 'a');
  assert.equal(out.ok, false);
  assert.equal(out.code, 'OUT_OF_RANGE');
  assert.equal(out.info.tooltip, '범위 초과');
});

test('클립보드 생성: 다중 선택 상대 오프셋/데이터 보존/원본 불변', () => {
  const timeline = deepFreeze(baseTimeline());
  const snapshot = JSON.parse(JSON.stringify(timeline));
  const result = createClipClipboard(timeline, ['b', 'a', 'a'], { playhead: 3 });
  assert.equal(result.ok, true);
  const cb = result.clipboard;
  assert.equal(cb.kind, 'monta.clip-placement-clipboard');
  assert.equal(cb.version, CLIP_PLACEMENT_VERSION);
  assert.equal(cb.baseStart, 0);
  assert.equal(cb.baseTrackId, 'v1');
  assert.equal(cb.originPlayhead, 3);
  assert.deepEqual(cb.clips.map((c) => [c.sourceId, c.startOffset, c.duration]), [
    ['a', 0, 4],
    ['b', 10, 4],
  ]);
  assert.equal(cb.clips[0].data.assetId, 'asset-a');
  assert.equal(cb.clips[1].data.name, 'B');
  assert.deepEqual(timeline, snapshot);

  assert.equal(createClipClipboard(timeline, []).code, 'INVALID_INPUT');
  assert.equal(createClipClipboard(timeline, ['missing']).code, 'CLIP_NOT_FOUND');
  assert.equal(createClipClipboard(timeline, ['a'], { playhead: NaN }).code, 'INVALID_INPUT');
});

test('다른 트랙 붙여넣기: 플레이헤드 기준 위치 + 다중 클립 상대 간격 보존', () => {
  const timeline = deepFreeze(baseTimeline());
  const snapshot = JSON.parse(JSON.stringify(timeline));
  const copied = createClipClipboard(timeline, ['a', 'b']);
  assert.equal(copied.ok, true);

  const result = pasteClipsAtPlayhead(timeline, copied.clipboard, {
    targetTrackId: 'v2',
    playhead: 20,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.added.map((c) => [c.id, c.trackId, c.start, c.duration]), [
    ['a-copy', 'v2', 20, 4],
    ['b-copy', 'v2', 30, 4],
  ]);
  assert.equal(result.added[1].start - result.added[0].start, 10, '원본 상대 간격 10 유지');
  assert.equal(result.added[0].assetId, 'asset-a');
  assert.deepEqual(result.undo, { type: 'remove-clips', clipIds: ['a-copy', 'b-copy'] });

  const v1 = result.timeline.tracks.find((t) => t.id === 'v1');
  const v2 = result.timeline.tracks.find((t) => t.id === 'v2');
  assert.equal(v1.clips.length, 2, '원본 트랙 유지');
  assert.equal(v2.clips.length, 2);
  assert.deepEqual(timeline, snapshot, '입력 타임라인 불변');
});

test('붙여넣기: 대상 트랙 생략 시 클립보드 원본 트랙 사용 + id 충돌 회피', () => {
  const timeline = {
    tracks: [track('v1', [clip('a', 0, 4), clip('a-copy', 50, 4)])],
  };
  const copied = createClipClipboard(timeline, ['a']);
  const result = pasteClipsAtPlayhead(timeline, copied.clipboard, { playhead: 100 });
  assert.equal(result.ok, true);
  assert.equal(result.added[0].trackId, 'v1');
  assert.equal(result.added[0].start, 100);
  assert.equal(result.added[0].id, 'a-copy-2');
});

test('붙여넣기 실패 사유: 겹침/잠금/숨김/범위 초과/트랙 없음', () => {
  const timeline = {
    tracks: [
      track('v1', [clip('a', 0, 4)]),
      track('v2', [clip('x', 20, 5)]),
      track('locked', [], { locked: true }),
      track('hidden', [], { hidden: true }),
    ],
    maxDuration: 30,
  };
  const copied = createClipClipboard(timeline, ['a']);

  const overlap = pasteClipsAtPlayhead(timeline, copied.clipboard, { targetTrackId: 'v2', playhead: 20 });
  assert.equal(overlap.ok, false);
  assert.equal(overlap.code, 'OVERLAP');
  assert.equal(overlap.reasons[0].conflictClipId, 'x');
  assert.equal(overlap.info.icon, 'overlap');
  assert.equal(overlap.info.tooltip, '겹침');

  const locked = pasteClipsAtPlayhead(timeline, copied.clipboard, { targetTrackId: 'locked', playhead: 0 });
  assert.equal(locked.code, 'TRACK_LOCKED');
  assert.equal(locked.info.icon, 'lock');

  const hidden = pasteClipsAtPlayhead(timeline, copied.clipboard, { targetTrackId: 'hidden', playhead: 0 });
  assert.equal(hidden.code, 'TRACK_HIDDEN');
  assert.equal(hidden.info.icon, 'eye-off');

  const trackRange = pasteClipsAtPlayhead(timeline, copied.clipboard, { targetTrackIndex: 99, playhead: 0 });
  assert.equal(trackRange.code, 'OUT_OF_RANGE');
  assert.equal(trackRange.info.tooltip, '범위 초과');

  const timeRange = pasteClipsAtPlayhead(timeline, copied.clipboard, { targetTrackId: 'v2', playhead: 28 });
  assert.equal(timeRange.code, 'OUT_OF_RANGE');
  assert.equal(timeRange.reasons[0].field, 'maxDuration');

  const negative = pasteClipsAtPlayhead(timeline, copied.clipboard, { targetTrackId: 'v2', playhead: -1 });
  assert.equal(negative.code, 'OUT_OF_RANGE');

  const missingTrack = pasteClipsAtPlayhead(timeline, copied.clipboard, { targetTrackId: 'nope', playhead: 0 });
  assert.equal(missingTrack.code, 'TRACK_NOT_FOUND');
});

test('붙여넣기: 붙여넣을 클립끼리 겹치면 OVERLAP, idGenerator 검증', () => {
  const timeline = { tracks: [track('v1', [])] };
  const raw = [
    { id: 'x', start: 0, duration: 3 },
    { id: 'y', start: 0, duration: 2 },
  ];
  const res = pasteClipsAtPlayhead(timeline, raw, { targetTrackId: 'v1', playhead: 10 });
  assert.equal(res.ok, false);
  assert.equal(res.code, 'OVERLAP');

  const ok = pasteClipsAtPlayhead(timeline, [{ id: 'x', start: 0, duration: 3 }], {
    targetTrackId: 'v1', playhead: 10, idGenerator: () => 'custom-id',
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.added[0].id, 'custom-id');

  const dup = pasteClipsAtPlayhead(timeline, [{ id: 'x', start: 0, duration: 3 }], {
    targetTrackId: 'v1', playhead: 10, idGenerator: () => '',
  });
  assert.equal(dup.code, 'INVALID_INPUT');
});

test('잘못된 입력 방어: 널 항목/음수 길이/NaN, 원본 배열 불변', () => {
  const timeline = deepFreeze({
    tracks: [
      null,
      { id: 'v1', clips: [null, clip('a', 0, 4), clip('bad-dur', 5, -1), clip('bad-nan', NaN, 2)] },
    ],
  });
  const snapshot = structuredClone(timeline);
  const normalized = normalizeClipTimeline(timeline);
  assert.equal(normalized.tracks.length, 1);
  assert.deepEqual(normalized.tracks[0].clips.map((c) => c.id), ['a']);

  const dup = duplicateClipOnTrack(timeline, 'a');
  assert.equal(dup.ok, true);
  assert.equal(dup.added[0].start, 4);
  assert.deepEqual(timeline, snapshot);

  const pasteBase = { tracks: [track('v1', [])] };
  assert.equal(pasteClipsAtPlayhead(pasteBase, [], { targetTrackId: 'v1', playhead: 0 }).code, 'EMPTY_CLIPBOARD');
  assert.equal(pasteClipsAtPlayhead(pasteBase, null, { targetTrackId: 'v1', playhead: 0 }).code, 'EMPTY_CLIPBOARD');
  assert.equal(pasteClipsAtPlayhead(pasteBase, [null], { targetTrackId: 'v1', playhead: 0 }).code, 'INVALID_INPUT');
  assert.equal(pasteClipsAtPlayhead(pasteBase, [{ id: 'a', start: 0, duration: -1 }], { targetTrackId: 'v1', playhead: 0 }).code, 'INVALID_INPUT');
  assert.equal(pasteClipsAtPlayhead(pasteBase, [{ id: 'a', start: NaN, duration: 2 }], { targetTrackId: 'v1', playhead: 0 }).code, 'INVALID_INPUT');
  assert.equal(pasteClipsAtPlayhead(pasteBase, [{ id: 'a', start: 0, duration: 2 }], { targetTrackId: 'v1', playhead: NaN }).code, 'INVALID_INPUT');
  assert.equal(pasteClipsAtPlayhead(pasteBase, [{ id: 'a', start: 0, duration: 2 }], { targetTrackId: 'v1' }).code, 'INVALID_INPUT');
});

test('플랫 타임라인 형식({clips, tracks}) 지원 및 원본 형식 유지', () => {
  const timeline = deepFreeze({
    tracks: [{ id: 'v1' }, { id: 'v2', locked: false }],
    clips: [{ id: 'a', trackId: 'v1', start: 0, duration: 4, assetId: 'x' }],
  });
  const dup = duplicateClipOnTrack(timeline, 'a');
  assert.equal(dup.ok, true);
  assert.equal(Array.isArray(dup.timeline.clips), true);
  assert.deepEqual(dup.timeline.clips.map((c) => [c.id, c.trackId, c.start]), [
    ['a', 'v1', 0],
    ['a-copy', 'v1', 4],
  ]);

  const copied = createClipClipboard(timeline, ['a']);
  const pasted = pasteClipsAtPlayhead(timeline, copied.clipboard, { targetTrackId: 'v2', playhead: 10 });
  assert.equal(pasted.ok, true);
  assert.equal(pasted.timeline.clips.length, 2);
  assert.deepEqual(pasted.timeline.clips[1], {
    id: 'a-copy', trackId: 'v2', start: 10, duration: 4, assetId: 'x',
  });
});

test('직렬화 왕복과 AI/API 명령 실행', () => {
  const timeline = baseTimeline();
  const copied = executeClipPlacementCommand(timeline, {
    op: 'clip.copy', clipIds: ['a'], serialize: true,
  });
  assert.equal(copied.ok, true);
  assert.equal(typeof copied.clipboardJson, 'string');
  const decoded = deserializeClipPlacementClipboard(copied.clipboardJson);
  assert.equal(decoded.ok, true);
  assert.deepEqual(decoded.clipboard, copied.clipboard);
  assert.throws(() => serializeClipPlacementClipboard({ clips: [] }), TypeError);
  assert.equal(deserializeClipPlacementClipboard('{bad json').code, 'INVALID_INPUT');

  const pasted = executeClipPlacementCommand(timeline, {
    op: 'timeline.clip.paste',
    clipboardJson: copied.clipboardJson,
    targetTrackId: 'v2',
    playhead: 40,
  });
  assert.equal(pasted.ok, true);
  assert.equal(pasted.added[0].start, 40);

  const dup = executeClipPlacementCommand(timeline, {
    op: 'clip.duplicate', clipId: 'a', options: { gap: 1, keepGap: true },
  });
  assert.equal(dup.ok, true);
  assert.equal(dup.added[0].start, 5);

  const unknown = executeClipPlacementCommand(timeline, { op: 'clip.unknown' });
  assert.equal(unknown.code, 'INVALID_INPUT');
  assert.equal(executeClipPlacementCommand(timeline, null).code, 'INVALID_INPUT');
});

test('레시피: 복사→붙여넣기→복제 순차 실행, 실패 시 step 반환', () => {
  const timeline = deepFreeze(baseTimeline());
  const snapshot = JSON.parse(JSON.stringify(timeline));
  const recipe = {
    steps: [
      { op: 'clip.copy', clipIds: ['a'], as: 'single' },
      { op: 'clip.paste', clipboardFrom: 'single', targetTrackId: 'v2', playhead: 20 },
      { op: 'clip.duplicate', clipId: 'a', gap: 0 },
    ],
  };
  const result = runClipPlacementRecipe(timeline, recipe);
  assert.equal(result.ok, true);
  assert.equal(result.results.length, 3);
  const v1 = result.timeline.tracks.find((t) => t.id === 'v1');
  const v2 = result.timeline.tracks.find((t) => t.id === 'v2');
  assert.deepEqual(v2.clips.map((c) => [c.id, c.start]), [['a-copy', 20]]);
  assert.equal(v1.clips.length, 3);
  assert.equal(v1.clips.find((c) => c.id === 'a-copy-2').start, 4, '붙여넣기로 a-copy가 이미 있어도 id 충돌 없이 배치');
  assert.deepEqual(timeline, snapshot);

  const failing = runClipPlacementRecipe(timeline, [
    { op: 'clip.copy', clipIds: ['a'] },
    { op: 'clip.paste', targetTrackId: 'locked', playhead: 0 },
    { op: 'clip.duplicate', clipId: 'a' },
  ]);
  assert.equal(failing.ok, false);
  assert.equal(failing.code, 'TRACK_LOCKED');
  assert.equal(failing.step, 1);
  assert.equal(failing.results.length, 2);
  assert.deepEqual(failing.timeline, timeline);

  const autoClipboard = runClipPlacementRecipe(timeline, [
    { op: 'clip.copy', clipIds: ['a'] },
    { op: 'clip.paste', targetTrackId: 'v2', playhead: 50 },
  ]);
  assert.equal(autoClipboard.ok, true, '직전 copy 클립보드를 자동 사용');

  const bad = runClipPlacementRecipe(timeline, [{ op: 'clip.paste', clipboardFrom: 'missing', playhead: 0 }]);
  assert.equal(bad.ok, false);
  assert.equal(bad.step, 0);
  assert.equal(runClipPlacementRecipe(timeline, null).code, 'INVALID_INPUT');
});
