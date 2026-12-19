import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLIP_ATTRIBUTE_RESET_VERSION,
  RESET_ATTRIBUTES,
  RESET_ATTRIBUTE_IDS,
  RESET_ATTRIBUTE_DEFAULTS,
  RESET_ATTRIBUTE_ICONS,
  RESET_ATTRIBUTE_META,
  RESET_SKIP_REASONS,
  RESET_BLOCK_REASONS,
  normalizeAttributeValue,
  getDefaultAttributeValue,
  isAttributeDefault,
  planClipAttributeReset,
  previewClipAttributeReset,
  executeClipAttributeReset,
  applyClipAttributeReset,
  undoClipAttributeReset,
  runClipAttributeResetRecipe,
} from '../src/modules/clip-attribute-reset-batch.mjs';

const DEFAULTS = {
  position: { x: 0, y: 0 },
  size: { width: 1, height: 1 },
  rotation: 0,
  opacity: 1,
  speed: 1,
  volume: 1,
};

function clip(id, attributes = {}, extra = {}) {
  return {
    id,
    trackId: extra.trackId ?? 'track-1',
    locked: extra.locked ?? false,
    active: extra.active ?? true,
    attributes: { ...attributes },
    ...extra.overrides,
  };
}

function baseClips() {
  return [
    clip('c1', {
      position: { x: 10, y: -5 },
      size: { width: 1.5, height: 1.5 },
      rotation: 15,
      opacity: 0.5,
      speed: 2,
      volume: 0.4,
    }),
    clip('c2', {
      position: { x: 0, y: 0 },
      size: { width: 1, height: 1 },
      rotation: 0,
      opacity: 0.8,
      speed: 1,
      volume: 1,
    }),
    clip('c3', {
      position: { x: 0, y: 0 },
      size: { width: 1, height: 1 },
      rotation: 0,
      opacity: 1,
      speed: 1,
      volume: 1,
    }),
  ];
}

test('상수·기본값·아이콘 메타 공개', () => {
  assert.equal(CLIP_ATTRIBUTE_RESET_VERSION, 1);
  assert.deepEqual(RESET_ATTRIBUTE_IDS, [
    'position',
    'size',
    'rotation',
    'opacity',
    'speed',
    'volume',
  ]);
  assert.equal(RESET_ATTRIBUTES.POSITION, 'position');
  assert.deepEqual(RESET_ATTRIBUTE_DEFAULTS, DEFAULTS);
  assert.equal(RESET_ATTRIBUTE_META.length, 6);
  for (const meta of RESET_ATTRIBUTE_META) {
    assert.equal(meta.icon, RESET_ATTRIBUTE_ICONS[meta.id]);
    assert.ok(meta.icon.length > 0);
    assert.deepEqual(meta.default, DEFAULTS[meta.id]);
  }
});

test('normalizeAttributeValue / getDefaultAttributeValue / isAttributeDefault', () => {
  assert.deepEqual(normalizeAttributeValue('position', { x: 1, y: 2, z: 9 }), { x: 1, y: 2 });
  assert.equal(normalizeAttributeValue('size', { width: 0, height: 1 }), null);
  assert.equal(normalizeAttributeValue('opacity', 1.5), null);
  assert.equal(normalizeAttributeValue('speed', 0.05), null);
  assert.equal(normalizeAttributeValue('volume', 3), null);
  assert.equal(normalizeAttributeValue('nope', 1), null);
  assert.deepEqual(getDefaultAttributeValue('size'), { width: 1, height: 1 });
  assert.equal(getDefaultAttributeValue('nope'), undefined);
  assert.equal(isAttributeDefault('opacity', 1), true);
  assert.equal(isAttributeDefault('opacity', 0.5), false);
  assert.equal(isAttributeDefault('position', { x: 0, y: 0 }), true);
  assert.equal(isAttributeDefault('position', { x: 1, y: 0 }), false);
  assert.equal(isAttributeDefault('nope', 1), false);
});

test('미리보기: 바뀌는 클립·항목만 추리고 이미 기본값인 항목 제외', () => {
  const input = {
    clips: baseClips(),
    selectedClipIds: ['c1', 'c2', 'c3'],
    attributes: ['position', 'size', 'rotation', 'opacity', 'speed', 'volume'],
  };
  const result = planClipAttributeReset(input);
  assert.equal(result.ok, true);
  assert.equal(result.status, 'ready');
  assert.equal(result.preview.clips.length, 2); // c3 all defaults excluded
  assert.equal(result.preview.defaultOnlyClips.length, 1);
  assert.equal(result.preview.defaultOnlyClips[0].clipId, 'c3');
  assert.equal(result.summary.clipCount, 2);
  assert.equal(result.summary.entryCount, 7); // c1 6 + c2 opacity 1
  assert.equal(result.summary.attributeCount, 6);
  assert.equal(result.summary.skippedCount, 0);
  const c1 = result.preview.clips.find((entry) => entry.clipId === 'c1');
  assert.equal(c1.changes.length, 6);
  const c2 = result.preview.clips.find((entry) => entry.clipId === 'c2');
  assert.equal(c2.changes.length, 1);
  assert.equal(c2.changes[0].attribute, 'opacity');
  assert.deepEqual(c2.changes[0].from, 0.8);
  assert.deepEqual(c2.changes[0].to, 1);
  assert.deepEqual(c2.unchangedAttributes, ['position', 'size', 'rotation', 'speed', 'volume']);
});

test('미리보기와 실행의 요약 수치가 동일하다', () => {
  const input = {
    clips: baseClips(),
    selectedClipIds: ['c1', 'c2'],
    attributes: ['position', 'opacity', 'volume'],
  };
  const preview = planClipAttributeReset(input);
  const executed = executeClipAttributeReset(input);
  assert.deepEqual(executed.summary, preview.summary);
  assert.deepEqual(executed.preview, preview.preview);
  assert.equal(previewClipAttributeReset, planClipAttributeReset);
});

test('실행: 기본값 적용 + 클립별 이전 값 스냅샷 + 변경 목록', () => {
  const clips = baseClips();
  const result = executeClipAttributeReset({
    clips,
    selectedClipIds: ['c1', 'c2'],
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'applied');
  assert.equal(result.summary.clipCount, 2);
  assert.equal(result.summary.entryCount, 7);

  const updatedC1 = result.clips.find((entry) => entry.id === 'c1');
  assert.deepEqual(updatedC1.attributes, DEFAULTS);
  const updatedC2 = result.clips.find((entry) => entry.id === 'c2');
  assert.equal(updatedC2.attributes.opacity, 1);
  assert.equal(updatedC2.attributes.speed, 1);
  const untouchedC3 = result.clips.find((entry) => entry.id === 'c3');
  assert.deepEqual(untouchedC3.attributes, DEFAULTS);

  assert.equal(result.snapshot.length, 2);
  const snapC1 = result.snapshot.find((entry) => entry.clipId === 'c1');
  assert.deepEqual(snapC1.before, {
    position: { x: 10, y: -5 },
    size: { width: 1.5, height: 1.5 },
    rotation: 15,
    opacity: 0.5,
    speed: 2,
    volume: 0.4,
  });
  const snapC2 = result.snapshot.find((entry) => entry.clipId === 'c2');
  assert.deepEqual(snapC2.before, { opacity: 0.8 });

  assert.equal(result.changes.length, 7);
  assert.equal(result.changes[0].clipId, 'c1');
  assert.equal(result.changes[0].attribute, 'position');
});

test('입력 불변성: 실행/미리보기 모두 원본을 변경하지 않는다', () => {
  const clips = baseClips();
  const frozen = structuredClone(clips);
  const input = { clips, selectedClipIds: ['c1', 'c2'], attributes: ['position', 'opacity'] };
  const before = structuredClone(input);
  planClipAttributeReset(input);
  executeClipAttributeReset(input);
  assert.deepEqual(clips, frozen);
  assert.deepEqual(input, before);
  const result = executeClipAttributeReset(input);
  assert.notEqual(result.clips, clips);
  assert.notEqual(result.clips[0], clips[0]);
});

test('속성 부분 선택: 선택한 항목만 초기화하고 나머지는 유지', () => {
  const result = executeClipAttributeReset({
    clips: baseClips(),
    selectedClipIds: ['c1'],
    attributes: ['opacity', 'volume'],
  });
  assert.equal(result.status, 'applied');
  assert.equal(result.summary.clipCount, 1);
  assert.equal(result.summary.attributeCount, 2);
  assert.equal(result.summary.entryCount, 2);
  const updated = result.clips.find((entry) => entry.id === 'c1');
  assert.equal(updated.attributes.opacity, 1);
  assert.equal(updated.attributes.volume, 1);
  assert.deepEqual(updated.attributes.position, { x: 10, y: -5 });
  assert.equal(updated.attributes.rotation, 15);
  assert.deepEqual(result.snapshot[0].before, { opacity: 0.5, volume: 0.4 });
});

test('잠긴 트랙·잠긴 클립·비활성 클립·없는 클립을 사유별로 건너뛴다', () => {
  const clips = [
    clip('on-locked-track', { opacity: 0.5 }, { trackId: 't-locked' }),
    clip('locked-clip', { opacity: 0.5 }, { locked: true }),
    clip('inactive-clip', { opacity: 0.5 }, { active: false }),
    clip('enabled-false', { opacity: 0.5 }, { active: undefined, overrides: { active: undefined, enabled: false } }),
    clip('ok', { opacity: 0.5 }),
  ];
  const result = executeClipAttributeReset({
    clips,
    tracks: [
      { id: 't-locked', locked: true },
      { id: 'track-1', locked: false },
    ],
    selectedClipIds: [
      'on-locked-track',
      'locked-clip',
      'inactive-clip',
      'enabled-false',
      'ok',
      'missing',
    ],
    attributes: ['opacity'],
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'applied');
  assert.equal(result.summary.clipCount, 1);
  assert.equal(result.summary.skippedCount, 5);
  const byId = new Map(result.skipped.map((entry) => [entry.clipId, entry]));
  assert.equal(byId.get('on-locked-track').reason, RESET_SKIP_REASONS.LOCKED_TRACK);
  assert.equal(byId.get('on-locked-track').trackId, 't-locked');
  assert.equal(byId.get('locked-clip').reason, RESET_SKIP_REASONS.LOCKED_CLIP);
  assert.equal(byId.get('inactive-clip').reason, RESET_SKIP_REASONS.INACTIVE_CLIP);
  assert.equal(byId.get('enabled-false').reason, RESET_SKIP_REASONS.INACTIVE_CLIP);
  assert.equal(byId.get('missing').reason, RESET_SKIP_REASONS.CLIP_NOT_FOUND);
  assert.equal(byId.get('missing').trackId, null);
  assert.equal(result.clips.find((entry) => entry.id === 'locked-clip').attributes.opacity, 0.5);
  assert.equal(result.clips.find((entry) => entry.id === 'ok').attributes.opacity, 1);
});

test('lockedTrackIds 옵션으로도 잠긴 트랙을 건너뛴다', () => {
  const result = planClipAttributeReset({
    clips: baseClips(),
    lockedTrackIds: ['track-1'],
    selectedClipIds: ['c1'],
    attributes: ['opacity'],
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'noop');
  assert.equal(result.skipped[0].reason, RESET_SKIP_REASONS.LOCKED_TRACK);
});

test('트랙 잠김과 클립 잠김이 겹치면 잠긴 트랙 사유를 우선한다', () => {
  const result = planClipAttributeReset({
    clips: [clip('c1', { opacity: 0.5 }, { trackId: 't1', locked: true })],
    tracks: [{ id: 't1', locked: true }],
    selectedClipIds: ['c1'],
    attributes: ['opacity'],
  });
  assert.equal(result.skipped[0].reason, RESET_SKIP_REASONS.LOCKED_TRACK);
});

test('중복 선택·중복 속성은 한 번만 처리하고 중복 목록을 반환한다', () => {
  const result = executeClipAttributeReset({
    clips: baseClips(),
    selectedClipIds: ['c1', 'c1', 'c2', 'c1'],
    attributes: ['opacity', 'opacity', 'volume'],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.selectedClipIds, ['c1', 'c2']);
  assert.deepEqual(result.duplicates, { clipIds: ['c1'], attributes: ['opacity'] });
  assert.equal(result.summary.clipCount, 2);
  assert.equal(result.summary.entryCount, 3); // c1 opacity+volume, c2 opacity
  assert.equal(result.snapshot.length, 2);
});

test('알 수 없는 속성은 UNKNOWN_ATTRIBUTE로 차단', () => {
  const result = planClipAttributeReset({
    clips: baseClips(),
    selectedClipIds: ['c1'],
    attributes: ['opacity', 'brightness'],
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'blocked');
  assert.equal(result.blocked.code, RESET_BLOCK_REASONS.UNKNOWN_ATTRIBUTE);
  assert.equal(result.blocked.attribute, 'brightness');
  assert.equal(result.preview, null);
});

test('빈 속성 목록·잘못된 속성 타입 차단', () => {
  const empty = planClipAttributeReset({
    clips: baseClips(),
    selectedClipIds: ['c1'],
    attributes: [],
  });
  assert.equal(empty.blocked.code, RESET_BLOCK_REASONS.EMPTY_ATTRIBUTES);

  const badType = planClipAttributeReset({
    clips: baseClips(),
    selectedClipIds: ['c1'],
    attributes: ['opacity', 3],
  });
  assert.equal(badType.blocked.code, RESET_BLOCK_REASONS.INVALID_ATTRIBUTES);

  const notArray = planClipAttributeReset({
    clips: baseClips(),
    selectedClipIds: ['c1'],
    attributes: 'opacity',
  });
  assert.equal(notArray.blocked.code, RESET_BLOCK_REASONS.INVALID_ATTRIBUTES);
});

test('잘못된 입력 방어: input/clips/selection/tracks', () => {
  assert.equal(
    planClipAttributeReset(null).blocked.code,
    RESET_BLOCK_REASONS.INVALID_INPUT,
  );
  assert.equal(
    planClipAttributeReset({ clips: 'nope', selectedClipIds: ['c1'] }).blocked.code,
    RESET_BLOCK_REASONS.INVALID_CLIPS,
  );
  assert.equal(
    planClipAttributeReset({ clips: [{}], selectedClipIds: ['c1'] }).blocked.code,
    RESET_BLOCK_REASONS.INVALID_CLIP,
  );
  assert.equal(
    planClipAttributeReset({
      clips: [clip('dup'), clip('dup')],
      selectedClipIds: ['dup'],
    }).blocked.code,
    RESET_BLOCK_REASONS.INVALID_CLIP,
  );
  assert.equal(
    planClipAttributeReset({ clips: baseClips(), selectedClipIds: [] }).blocked.code,
    RESET_BLOCK_REASONS.INVALID_SELECTION,
  );
  assert.equal(
    planClipAttributeReset({ clips: baseClips(), selectedClipIds: [null] }).blocked.code,
    RESET_BLOCK_REASONS.INVALID_SELECTION,
  );
  assert.equal(
    planClipAttributeReset({
      clips: baseClips(),
      selectedClipIds: ['c1'],
      tracks: [{ id: 'track-1', locked: 'yes' }],
    }).blocked.code,
    RESET_BLOCK_REASONS.INVALID_TRACKS,
  );
  assert.equal(
    planClipAttributeReset({
      clips: baseClips(),
      selectedClipIds: ['c1'],
      tracks: 'bad',
    }).blocked.code,
    RESET_BLOCK_REASONS.INVALID_TRACKS,
  );
  assert.equal(
    planClipAttributeReset({
      clips: [clip('c1', {}, { overrides: { locked: 'yes' } })],
      selectedClipIds: ['c1'],
    }).blocked.code,
    RESET_BLOCK_REASONS.INVALID_CLIP,
  );
});

test('클립 속성 값이 잘못되면 INVALID_VALUE로 차단하고 위치를 알려준다', () => {
  const result = executeClipAttributeReset({
    clips: [clip('bad', { opacity: 2.5 })],
    selectedClipIds: ['bad'],
    attributes: ['opacity'],
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'blocked');
  assert.equal(result.blocked.code, RESET_BLOCK_REASONS.INVALID_VALUE);
  assert.equal(result.blocked.clipId, 'bad');
  assert.equal(result.blocked.attribute, 'opacity');
});

test('모두 기본값이면 noop, 스냅샷 비고 입력 불변', () => {
  const clips = baseClips();
  const result = executeClipAttributeReset({
    clips,
    selectedClipIds: ['c3'],
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'noop');
  assert.deepEqual(result.snapshot, []);
  assert.deepEqual(result.changes, []);
  assert.equal(result.summary.entryCount, 0);
  assert.deepEqual(result.clips, clips);
  assert.notEqual(result.clips, clips);
});

test('선택이 모두 건너뛰어지면 noop이고 건너뛴 사유는 유지된다', () => {
  const result = executeClipAttributeReset({
    clips: [clip('inactive', { opacity: 0.5 }, { active: false })],
    selectedClipIds: ['inactive'],
    attributes: ['opacity'],
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'noop');
  assert.equal(result.skipped.length, 1);
  assert.equal(result.skipped[0].reason, RESET_SKIP_REASONS.INACTIVE_CLIP);
  assert.deepEqual(result.snapshot, []);
});

test('속성 미지정 시 전체 속성 대상으로 판정한다', () => {
  const result = planClipAttributeReset({
    clips: baseClips(),
    selectedClipIds: ['c1'],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.attributes, [...RESET_ATTRIBUTE_IDS]);
  assert.equal(result.summary.attributeCount, 6);
});

test('속성별 아이콘·체크 상태 메타를 미리보기에 제공한다', () => {
  const result = planClipAttributeReset({
    clips: baseClips(),
    selectedClipIds: ['c1', 'c2'],
    attributes: ['position', 'opacity'],
  });
  assert.equal(result.preview.attributes.length, 2);
  const opacity = result.preview.attributes.find((entry) => entry.id === 'opacity');
  assert.equal(opacity.icon, RESET_ATTRIBUTE_ICONS.opacity);
  assert.equal(opacity.selected, true);
  assert.equal(opacity.changedClipCount, 2);
  assert.deepEqual(opacity.default, 1);
  const position = result.preview.attributes.find((entry) => entry.id === 'position');
  assert.equal(position.icon, RESET_ATTRIBUTE_ICONS.position);
  assert.equal(position.changedClipCount, 1);
  assert.deepEqual(position.default, { x: 0, y: 0 });
  assert.deepEqual(result.preview.changedAttributeIds, ['position', 'opacity']);
});

test('되돌리기: 스냅샷으로 이전 값 복원', () => {
  const clips = baseClips();
  const executed = executeClipAttributeReset({
    clips,
    selectedClipIds: ['c1', 'c2'],
    attributes: ['position', 'opacity'],
  });
  const undone = undoClipAttributeReset(executed.clips, executed.snapshot);
  assert.equal(undone.ok, true);
  assert.equal(undone.status, 'undone');
  assert.equal(undone.restored.length, 2);
  assert.deepEqual(undone.clips, clips);
  assert.deepEqual(executed.clips, (() => {
    const copy = structuredClone(clips);
    copy[0].attributes.position = { x: 0, y: 0 };
    copy[0].attributes.opacity = 1;
    copy[1].attributes.position = { x: 0, y: 0 };
    copy[1].attributes.opacity = 1;
    return copy;
  })());
});

test('되돌리기: 스냅샷 JSON 왕복 후에도 복원 가능', () => {
  const clips = baseClips();
  const executed = executeClipAttributeReset({
    clips,
    selectedClipIds: ['c1'],
    attributes: ['position', 'size'],
  });
  const roundTripped = JSON.parse(JSON.stringify(executed.snapshot));
  const undone = undoClipAttributeReset(executed.clips, roundTripped);
  assert.equal(undone.ok, true);
  assert.deepEqual(undone.clips, clips);
});

test('되돌리기: 빈 스냅샷·잘못된 입력 차단', () => {
  const empty = undoClipAttributeReset(baseClips(), []);
  assert.equal(empty.ok, false);
  assert.equal(empty.blocked.code, RESET_BLOCK_REASONS.NOTHING_TO_UNDO);

  const badSnapshot = undoClipAttributeReset(baseClips(), [{ before: {} }]);
  assert.equal(badSnapshot.blocked.code, RESET_BLOCK_REASONS.INVALID_INPUT);

  const unknownAttr = undoClipAttributeReset(baseClips(), [
    { clipId: 'c1', before: { brightness: 2 } },
  ]);
  assert.equal(unknownAttr.blocked.code, RESET_BLOCK_REASONS.UNKNOWN_ATTRIBUTE);

  const invalidValue = undoClipAttributeReset(baseClips(), [
    { clipId: 'c1', before: { opacity: 5 } },
  ]);
  assert.equal(invalidValue.blocked.code, RESET_BLOCK_REASONS.INVALID_VALUE);

  const missingClip = undoClipAttributeReset(baseClips(), [
    { clipId: 'ghost', before: { opacity: 0.5 } },
  ]);
  assert.equal(missingClip.ok, true);
  assert.equal(missingClip.status, 'noop');
  assert.equal(missingClip.skipped[0].reason, RESET_SKIP_REASONS.CLIP_NOT_FOUND);
});

test('AI 레시피: 초기화 → 되돌리기 순차 실행', () => {
  const clips = baseClips();
  const recipe = runClipAttributeResetRecipe(
    clips,
    [
      { type: 'reset', clipIds: ['c1', 'c2'], attributes: ['opacity', 'volume'] },
      { type: 'undo' },
    ],
  );
  assert.equal(recipe.ok, true);
  assert.equal(recipe.steps.length, 2);
  assert.equal(recipe.steps[0].status, 'applied');
  assert.equal(recipe.steps[0].summary.entryCount, 3);
  assert.equal(recipe.steps[1].status, 'undone');
  assert.equal(recipe.undoDepth, 0);
  assert.deepEqual(recipe.clips, clips);
});

test('AI 레시피: 기본값 클립은 noop, 잠긴 클립은 스킵 사유 유지', () => {
  const recipe = runClipAttributeResetRecipe(
    baseClips(),
    [
      { type: 'reset', clipIds: ['c3'], attributes: ['opacity'] },
      { type: 'reset', clipIds: ['c1', 'c2'], attributes: ['opacity'] },
    ],
    { tracks: [{ id: 'track-1', locked: false }] },
  );
  assert.equal(recipe.ok, true);
  assert.equal(recipe.steps[0].status, 'noop');
  assert.equal(recipe.steps[1].status, 'applied');
  assert.equal(recipe.steps[1].summary.clipCount, 2);
});

test('AI 레시피: 잘못된 레시피·알 수 없는 단계·되돌릴 것 없음', () => {
  assert.equal(
    runClipAttributeResetRecipe(baseClips(), []).blocked.code,
    RESET_BLOCK_REASONS.INVALID_RECIPE,
  );
  assert.equal(
    runClipAttributeResetRecipe(baseClips(), 'reset').blocked.code,
    RESET_BLOCK_REASONS.INVALID_RECIPE,
  );
  assert.equal(
    runClipAttributeResetRecipe(baseClips(), [null]).blocked.code,
    RESET_BLOCK_REASONS.INVALID_RECIPE,
  );
  assert.equal(
    runClipAttributeResetRecipe(baseClips(), [{ type: 'explode' }]).blocked.code,
    RESET_BLOCK_REASONS.UNKNOWN_COMMAND,
  );
  const noUndo = runClipAttributeResetRecipe(baseClips(), [{ type: 'undo' }]);
  assert.equal(noUndo.ok, false);
  assert.equal(noUndo.status, 'blocked');
  assert.equal(noUndo.steps[0].blocked.code, RESET_BLOCK_REASONS.NOTHING_TO_UNDO);
});

test('API 별칭 applyClipAttributeReset은 executeClipAttributeReset과 동일하다', () => {
  assert.equal(applyClipAttributeReset, executeClipAttributeReset);
  const result = applyClipAttributeReset({
    clips: baseClips(),
    selectedClipIds: ['c1'],
    attributes: ['rotation'],
  });
  assert.equal(result.status, 'applied');
  assert.equal(result.clips[0].attributes.rotation, 0);
  assert.deepEqual(result.snapshot[0].before, { rotation: 15 });
});

test('이미 기본값인 항목은 변경 목록·스냅샷에서 제외된다', () => {
  const result = executeClipAttributeReset({
    clips: [clip('c1', { position: { x: 0, y: 0 }, opacity: 0.3, speed: 1 })],
    selectedClipIds: ['c1'],
    attributes: ['position', 'opacity', 'speed'],
  });
  assert.equal(result.summary.entryCount, 1);
  assert.equal(result.summary.attributeCount, 1);
  assert.equal(result.changes.length, 1);
  assert.equal(result.changes[0].attribute, 'opacity');
  assert.deepEqual(result.snapshot[0].before, { opacity: 0.3 });
  assert.deepEqual(result.preview.changedAttributeIds, ['opacity']);
  assert.deepEqual(result.preview.clips[0].unchangedAttributes, ['position', 'speed']);
});
