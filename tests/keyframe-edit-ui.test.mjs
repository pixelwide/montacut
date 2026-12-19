import test from 'node:test';
import assert from 'node:assert/strict';

import {
  KEYFRAME_PROPERTIES,
  KEYFRAME_PROPERTY_KEYS,
  INTERPOLATION_TYPES,
  SNAP_TARGET_TYPES,
  getKeyframeProperty,
  normalizeClipRange,
  normalizeInterpolation,
  normalizeBezierHandles,
  cubicBezierEasing,
  applyEasing,
  normalizeTrack,
  evaluateTrack,
  planSelectionChange,
  planMoveKeyframes,
  planDeleteKeyframes,
  planDuplicateKeyframes,
  planKeyframeEdit,
  computeGraphView,
  timeToPixelX,
  valueToPixelY,
  pixelXToTime,
  pixelYToValue,
} from '../src/modules/keyframe-edit-ui.mjs';

const approx = (actual, expected, tolerance = 1e-6) => {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${actual} ≈ ${expected} (tol ${tolerance})`
  );
};

const deepFreeze = (value) => {
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
};

const track = (property, keyframes) => ({ property, keyframes });

// ---------------------------------------------------------------------------
// 속성 정의 / 클립 범위
// ---------------------------------------------------------------------------

test('속성 정의: 위치·크기·회전·불투명도·볼륨 7개 키와 메타데이터', () => {
  assert.deepEqual(KEYFRAME_PROPERTY_KEYS, ['x', 'y', 'width', 'height', 'rotation', 'opacity', 'volume']);
  for (const key of KEYFRAME_PROPERTY_KEYS) {
    const def = KEYFRAME_PROPERTIES[key];
    assert.equal(def.key, key);
    assert.equal(typeof def.label, 'string');
    assert.equal(typeof def.unit, 'string');
    assert.ok(Number.isFinite(def.min) && Number.isFinite(def.max) && def.max > def.min);
    assert.ok(def.default >= def.min && def.default <= def.max);
    assert.ok(def.step > 0);
    assert.ok(Number.isInteger(def.decimals) && def.decimals >= 0);
  }
  assert.ok(Object.isFrozen(KEYFRAME_PROPERTIES));
  assert.ok(Object.isFrozen(KEYFRAME_PROPERTIES.opacity));
  assert.equal(getKeyframeProperty('opacity').max, 100);
  assert.equal(getKeyframeProperty('nope'), null);
  assert.equal(getKeyframeProperty(null), null);
  assert.deepEqual(INTERPOLATION_TYPES, ['linear', 'easeIn', 'easeOut', 'easeInOut', 'step', 'bezier']);
});

test('normalizeClipRange: 객체/배열/숫자 형태와 오류', () => {
  assert.deepEqual(normalizeClipRange({ start: 1, end: 5 }).clipRange, { start: 1, end: 5 });
  assert.deepEqual(normalizeClipRange({ start: 2, duration: 3 }).clipRange, { start: 2, end: 5 });
  assert.deepEqual(normalizeClipRange([1, 4]).clipRange, { start: 1, end: 4 });
  assert.deepEqual(normalizeClipRange(6).clipRange, { start: 0, end: 6 });
  assert.equal(normalizeClipRange(null).clipRange, null);

  const bad = normalizeClipRange({ start: 5, end: 1 });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, '잘못된_클립_범위');
  assert.equal(normalizeClipRange({ start: NaN, end: 1 }).ok, false);
});

// ---------------------------------------------------------------------------
// 베지어 / 이징
// ---------------------------------------------------------------------------

test('normalizeInterpolation: 표준 이름과 별칭, 미지 값은 fallback', () => {
  assert.equal(normalizeInterpolation('ease-in').interpolation, 'easeIn');
  assert.equal(normalizeInterpolation('EASE_OUT').interpolation, 'easeOut');
  assert.equal(normalizeInterpolation('easeInOut').interpolation, 'easeInOut');
  assert.equal(normalizeInterpolation('hold').interpolation, 'step');
  assert.equal(normalizeInterpolation('cubic-bezier').interpolation, 'bezier');
  const unknown = normalizeInterpolation('bounce', 'easeIn');
  assert.equal(unknown.interpolation, 'easeIn');
  assert.equal(unknown.known, false);
  assert.equal(normalizeInterpolation(null).interpolation, 'linear');
});

test('normalizeBezierHandles: 기본값·클램프·역전 보정·비유한 대체·동결', () => {
  const def = normalizeBezierHandles(undefined);
  assert.deepEqual({ ...def }, { x1: 0, y1: 0, x2: 1, y2: 1 });
  assert.ok(Object.isFrozen(def));

  const clamped = normalizeBezierHandles({ x1: -2, y1: 0.3, x2: 5, y2: 0.7 });
  assert.equal(clamped.x1, 0);
  assert.equal(clamped.x2, 1);
  assert.equal(clamped.y1, 0.3);
  assert.equal(clamped.y2, 0.7);

  const swapped = normalizeBezierHandles({ x1: 0.8, y1: 0.2, x2: 0.2, y2: 0.9 });
  assert.equal(swapped.x1, 0.2);
  assert.equal(swapped.x2, 0.8);
  assert.equal(swapped.y1, 0.9);
  assert.equal(swapped.y2, 0.2);

  const fallback = normalizeBezierHandles([NaN, 0.5, 'x', 0.25]);
  assert.equal(fallback.x1, 0);
  assert.equal(fallback.y1, 0.5);
  assert.equal(fallback.x2, 1);
  assert.equal(fallback.y2, 0.25);

  const extreme = normalizeBezierHandles({ x1: 0, y1: 99, x2: 1, y2: -99 });
  assert.equal(extreme.y1, 4);
  assert.equal(extreme.y2, -4);

  const rounded = normalizeBezierHandles({ x1: 0.123456789, y1: 0.987654321, x2: 0.5, y2: 0.5 });
  assert.equal(rounded.x1, 0.123457);
  assert.equal(rounded.y1, 0.987654);
});

test('cubicBezierEasing: 경계값, 선형 동일성, 단조 증가', () => {
  const linear = { x1: 0, y1: 0, x2: 1, y2: 1 };
  assert.equal(cubicBezierEasing(linear, 0), 0);
  assert.equal(cubicBezierEasing(linear, 1), 1);
  approx(cubicBezierEasing(linear, 0.37), 0.37);
  assert.equal(cubicBezierEasing(linear, -1), 0);
  assert.equal(cubicBezierEasing(linear, 2), 1);

  const ease = { x1: 0.42, y1: 0, x2: 0.58, y2: 1 };
  let prev = -Infinity;
  for (let i = 0; i <= 20; i += 1) {
    const y = cubicBezierEasing(ease, i / 20);
    assert.ok(y >= prev - 1e-9, 'y must be non-decreasing');
    prev = y;
  }
  approx(cubicBezierEasing(ease, 0.5), 0.5, 1e-4);
});

test('applyEasing: linear/easeIn/easeOut/easeInOut/step/bezier 및 t 클램프', () => {
  approx(applyEasing('linear', 0.25), 0.25);
  approx(applyEasing('easeIn', 0.5), 0.25);
  approx(applyEasing('easeOut', 0.5), 0.75);
  approx(applyEasing('easeInOut', 0.25), 0.125);
  approx(applyEasing('easeInOut', 0.75), 0.875);
  assert.equal(applyEasing('step', 0.9), 0);
  approx(applyEasing('bezier', 0.5, { x1: 0, y1: 0, x2: 1, y2: 1 }), 0.5);
  assert.equal(applyEasing('linear', -3), 0);
  assert.equal(applyEasing('linear', 3), 1);
  assert.ok(Number.isNaN(applyEasing('linear', NaN)));
  approx(applyEasing('unknown', 0.4), 0.4);
});

// ---------------------------------------------------------------------------
// 트랙 정규화
// ---------------------------------------------------------------------------

test('normalizeTrack: 시간순 정렬, 누락 id 생성, 통계', () => {
  const input = track('opacity', [
    { time: 2, value: 50 },
    { time: 0, value: 100 },
    { time: 1, value: 80 },
  ]);
  const result = normalizeTrack(input);
  assert.equal(result.ok, true);
  assert.equal(result.status, '정규화_완료');
  assert.deepEqual(result.track.keyframes.map((k) => k.time), [0, 1, 2]);
  assert.deepEqual(result.track.keyframes.map((k) => k.value), [100, 80, 50]);
  assert.deepEqual(result.track.keyframes.map((k) => k.id), ['kf-2', 'kf-3', 'kf-1']);
  assert.equal(result.stats.inputCount, 3);
  assert.equal(result.stats.outputCount, 3);
  assert.equal(result.stats.sorted, true);
  assert.ok(result.reasonCodes.includes('키프레임_ID_생성'));
  assert.equal(result.track.keyframes[0].interpolation, 'linear');
  assert.equal(result.track.keyframes[0].easing, null);
});

test('normalizeTrack: epsilon 이내 중복 시간 병합(나중 입력 우선)', () => {
  const result = normalizeTrack(track('x', [
    { id: 'a', time: 1, value: 10 },
    { id: 'b', time: 1.0000001, value: 20, interpolation: 'easeIn' },
    { id: 'c', time: 2, value: 30 },
  ]));
  assert.equal(result.ok, true);
  assert.equal(result.stats.mergedCount, 1);
  assert.equal(result.track.keyframes.length, 2);
  assert.equal(result.track.keyframes[0].id, 'b');
  assert.equal(result.track.keyframes[0].value, 20);
  assert.equal(result.track.keyframes[0].interpolation, 'easeIn');
  assert.ok(result.reasonCodes.includes('중복_시간_병합'));
});

test('normalizeTrack: 클립 범위와 속성 범위 클램프 + 경고', () => {
  const result = normalizeTrack(track('opacity', [
    { id: 'a', time: -1, value: -20 },
    { id: 'b', time: 3, value: 150 },
    { id: 'c', time: 6, value: 50 },
  ]), { clipRange: { start: 0, end: 5 } });
  assert.equal(result.ok, true);
  const kfs = result.track.keyframes;
  assert.deepEqual(kfs.map((k) => k.time), [0, 3, 5]);
  assert.deepEqual(kfs.map((k) => k.value), [0, 100, 50]);
  assert.equal(result.stats.clampedTimeCount, 2);
  assert.equal(result.stats.clampedValueCount, 2);
  assert.ok(result.reasonCodes.includes('시간_클램프'));
  assert.ok(result.reasonCodes.includes('값_클램프'));
});

test('normalizeTrack: 클램프로 경계에 몰린 키프레임도 중복 병합', () => {
  const result = normalizeTrack(track('rotation', [
    { id: 'a', time: 6, value: 10 },
    { id: 'b', time: 9, value: 20 },
  ]), { clipRange: { start: 0, end: 5 } });
  assert.equal(result.track.keyframes.length, 1);
  assert.equal(result.track.keyframes[0].id, 'b');
  assert.equal(result.track.keyframes[0].time, 5);
  assert.equal(result.track.keyframes[0].value, 20);
});

test('normalizeTrack: 비유한 키프레임 제외(오류), 잘못된 구조 오류', () => {
  const dropped = normalizeTrack(track('opacity', [
    { id: 'ok', time: 0, value: 50 },
    { id: 'bad-time', time: NaN, value: 10 },
    { id: 'bad-value', time: 1, value: Infinity },
    null,
  ]));
  assert.equal(dropped.ok, false);
  assert.equal(dropped.stats.droppedCount, 3);
  assert.equal(dropped.track.keyframes.length, 1);
  assert.ok(dropped.reasonCodes.includes('잘못된_키프레임'));

  const notObject = normalizeTrack('nope');
  assert.equal(notObject.ok, false);
  assert.equal(notObject.reasonCodes.includes('트랙_아님'), true);

  const badList = normalizeTrack({ property: 'opacity', keyframes: 'nope' });
  assert.equal(badList.ok, false);
  assert.ok(badList.reasonCodes.includes('키프레임_목록_아님'));

  const badProp = normalizeTrack(track('bogus', [{ id: 'a', time: 0, value: 1 }]));
  assert.equal(badProp.ok, false);
  assert.ok(badProp.reasonCodes.includes('알수_없는_속성'));

  const badClip = normalizeTrack(track('opacity', []), { clipRange: { start: 3, end: 1 } });
  assert.equal(badClip.ok, false);
  assert.ok(badClip.reasonCodes.includes('잘못된_클립_범위'));
});

test('normalizeTrack: 중복 id 보정, 알 수 없는 보간 대체, 베지어 핸들 정규화', () => {
  const result = normalizeTrack(track('x', [
    { id: 'k', time: 0, value: 0, interpolation: 'bezier', easing: { x1: 2, y1: 0.2, x2: 0.5, y2: 0.8 } },
    { id: 'k', time: 1, value: 10, interpolation: 'wobble' },
  ]));
  assert.equal(result.ok, true);
  assert.deepEqual(result.track.keyframes.map((k) => k.id), ['k', 'k-2']);
  assert.equal(result.track.keyframes[1].interpolation, 'linear');
  assert.ok(result.reasonCodes.includes('중복_ID_보정'));
  assert.ok(result.reasonCodes.includes('알수_없는_보간'));
  const easing = result.track.keyframes[0].easing;
  // x1=2→1, x2=0.5 → 역전 보정으로 두 제어점 교환
  assert.equal(easing.x1, 0.5);
  assert.equal(easing.x2, 1);
  assert.equal(easing.y1, 0.8);
  assert.equal(easing.y2, 0.2);
  assert.ok(Object.isFrozen(easing));
});

test('normalizeTrack: clampValues:false면 값 범위를 건드리지 않음', () => {
  const result = normalizeTrack(track('opacity', [{ id: 'a', time: 0, value: 250 }]), {
    clampValues: false,
  });
  assert.equal(result.ok, true);
  assert.equal(result.track.keyframes[0].value, 250);
  assert.equal(result.stats.clampedValueCount, 0);
});

test('normalizeTrack: 빈 트랙은 정상, 입력 불변', () => {
  const empty = normalizeTrack(track('opacity', []));
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.track.keyframes, []);
  assert.equal(empty.stats.outputCount, 0);

  const input = deepFreeze(track('opacity', [
    { id: 'a', time: 2, value: 10 },
    { id: 'b', time: 1, value: 20 },
  ]));
  const result = normalizeTrack(input, { clipRange: { start: 0, end: 5 } });
  assert.equal(result.ok, true);
  assert.equal(result.track.keyframes[0].time, 1);
  // 원본 순서 유지 확인
  assert.equal(input.keyframes[0].time, 2);
  // 같은 입력은 같은 결과
  assert.deepEqual(normalizeTrack(input).track, normalizeTrack(input).track);
});

// ---------------------------------------------------------------------------
// 보간 평가
// ---------------------------------------------------------------------------

const linearTrack = () => track('opacity', [
  { id: 'a', time: 0, value: 0 },
  { id: 'b', time: 2, value: 100 },
  { id: 'c', time: 4, value: 50 },
]);

test('evaluateTrack: 선형 보간과 구간 메타데이터', () => {
  const result = evaluateTrack(linearTrack(), 1);
  assert.equal(result.ok, true);
  approx(result.value, 50);
  assert.equal(result.segment.fromId, 'a');
  assert.equal(result.segment.toId, 'b');
  assert.equal(result.segment.interpolation, 'linear');
  approx(result.segment.progress, 0.5);
  approx(result.segment.easedProgress, 0.5);

  approx(evaluateTrack(linearTrack(), 3).value, 75);
  approx(evaluateTrack(linearTrack(), 0).value, 0);
  approx(evaluateTrack(linearTrack(), 2).value, 100);
});

test('evaluateTrack: 구간 밖 값 유지(첫/마지막 키프레임)', () => {
  assert.equal(evaluateTrack(linearTrack(), -5).value, 0);
  assert.equal(evaluateTrack(linearTrack(), -5).segment, null);
  assert.equal(evaluateTrack(linearTrack(), 99).value, 50);
  assert.equal(evaluateTrack(linearTrack(), 99).segment, null);
});

test('evaluateTrack: 이징 종류별 값 산출', () => {
  const make = (interpolation) => track('x', [
    { id: 'a', time: 0, value: 0, interpolation },
    { id: 'b', time: 2, value: 100 },
  ]);
  approx(evaluateTrack(make('linear'), 1).value, 50);
  approx(evaluateTrack(make('easeIn'), 1).value, 25);
  approx(evaluateTrack(make('easeOut'), 1).value, 75);
  approx(evaluateTrack(make('easeInOut'), 0.5).value, 12.5);
  approx(evaluateTrack(make('easeInOut'), 1.5).value, 87.5);
});

test('evaluateTrack: step은 다음 키프레임 전까지 시작값 유지', () => {
  const t = track('x', [
    { id: 'a', time: 0, value: 10, interpolation: 'step' },
    { id: 'b', time: 2, value: 90, interpolation: 'linear' },
    { id: 'c', time: 4, value: 30 },
  ]);
  assert.equal(evaluateTrack(t, 0).value, 10);
  assert.equal(evaluateTrack(t, 1.999).value, 10);
  assert.equal(evaluateTrack(t, 2).value, 90);
  approx(evaluateTrack(t, 3).value, 60);
  assert.equal(evaluateTrack(t, 4).value, 30);
});

test('evaluateTrack: bezier 보간과 핸들 정규화 반영', () => {
  const handles = { x1: 0.25, y1: 0.1, x2: 0.25, y2: 1 };
  const t = track('x', [
    { id: 'a', time: 0, value: 0, interpolation: 'bezier', easing: handles },
    { id: 'b', time: 2, value: 100 },
  ]);
  const result = evaluateTrack(t, 1);
  approx(result.value, cubicBezierEasing(handles, 0.5) * 100);
  assert.equal(result.segment.interpolation, 'bezier');
  assert.equal(result.segment.easing.x1, 0.25);
  // 정규화된 핸들이 구간 메타데이터에 반영됨
  const clamped = evaluateTrack(track('x', [
    { id: 'a', time: 0, value: 0, interpolation: 'bezier', easing: { x1: -1, y1: 0, x2: 2, y2: 1 } },
    { id: 'b', time: 2, value: 100 },
  ]), 1);
  approx(clamped.value, 50);
});

test('evaluateTrack: 빈 트랙/단일 키프레임/잘못된 입력', () => {
  const empty = evaluateTrack(track('opacity', []), 1);
  assert.equal(empty.ok, true);
  assert.equal(empty.value, null);
  assert.equal(empty.empty, true);
  assert.ok(empty.reasonCodes.includes('빈_트랙'));

  const single = evaluateTrack(track('opacity', [{ id: 'a', time: 2, value: 40 }]), 0);
  assert.equal(single.value, 40);
  assert.equal(single.segment, null);
  assert.equal(evaluateTrack(track('opacity', [{ id: 'a', time: 2, value: 40 }]), 9).value, 40);

  const badTime = evaluateTrack(linearTrack(), NaN);
  assert.equal(badTime.ok, false);
  assert.equal(badTime.value, null);
  assert.ok(badTime.reasonCodes.includes('잘못된_시간'));

  const badTrack = evaluateTrack({ property: 'nope', keyframes: [] }, 0);
  assert.equal(badTrack.ok, false);
  assert.equal(badTrack.value, null);
});

// ---------------------------------------------------------------------------
// 선택 계획
// ---------------------------------------------------------------------------

const selTrack = () => track('opacity', [
  { id: 'a', time: 0, value: 0 },
  { id: 'b', time: 1, value: 25 },
  { id: 'c', time: 2, value: 50 },
  { id: 'd', time: 3, value: 75 },
]);

test('planSelectionChange: replace/add/remove/toggle/clear/all/invert', () => {
  const t = deepFreeze(selTrack());

  const replace = planSelectionChange(t, ['a', 'b'], { type: 'replace', ids: ['c', 'd'] });
  assert.equal(replace.ok, true);
  assert.deepEqual(replace.selection, ['c', 'd']);
  assert.deepEqual(replace.added, ['c', 'd']);
  assert.deepEqual(replace.removed, ['a', 'b']);
  assert.equal(replace.changed, true);

  const add = planSelectionChange(t, ['a'], { type: 'add', ids: ['c'] });
  assert.deepEqual(add.selection, ['a', 'c']);
  assert.deepEqual(add.added, ['c']);

  const remove = planSelectionChange(t, ['a', 'b', 'c'], { type: 'remove', ids: ['b'] });
  assert.deepEqual(remove.selection, ['a', 'c']);
  assert.deepEqual(remove.removed, ['b']);

  const toggle = planSelectionChange(t, ['a', 'b'], { type: 'toggle', ids: ['b', 'd'] });
  assert.deepEqual(toggle.selection, ['a', 'd']);

  const clear = planSelectionChange(t, ['a', 'b'], { type: 'clear' });
  assert.deepEqual(clear.selection, []);
  assert.deepEqual(clear.removed, ['a', 'b']);

  const all = planSelectionChange(t, ['a'], { type: 'all' });
  assert.deepEqual(all.selection, ['a', 'b', 'c', 'd']);

  const invert = planSelectionChange(t, ['a', 'c'], { type: 'invert' });
  assert.deepEqual(invert.selection, ['b', 'd']);
});

test('planSelectionChange: range 선택과 시간순 정렬, 변경 없음 상태', () => {
  const t = selTrack();
  const range = planSelectionChange(t, [], { type: 'range', startTime: 0.5, endTime: 2.5 });
  assert.deepEqual(range.selection, ['b', 'c']);

  const same = planSelectionChange(t, ['b', 'a'], { type: 'replace', ids: ['b', 'a'] });
  assert.deepEqual(same.selection, ['a', 'b']);
  assert.equal(same.changed, false);
  assert.equal(same.status, '변경_없음');
});

test('planSelectionChange: 없는 id 경고, 잘못된 동작/범위 오류', () => {
  const t = selTrack();
  const missing = planSelectionChange(t, [], { type: 'add', ids: ['zzz', 'a'] });
  assert.equal(missing.ok, true);
  assert.deepEqual(missing.selection, ['a']);
  assert.ok(missing.reasonCodes.includes('없는_키프레임'));

  const badAction = planSelectionChange(t, [], { type: 'explode' });
  assert.equal(badAction.ok, false);
  assert.ok(badAction.reasonCodes.includes('알수_없는_선택_동작'));

  const badRange = planSelectionChange(t, [], { type: 'range', startTime: 'a', endTime: 1 });
  assert.equal(badRange.ok, false);
  assert.ok(badRange.reasonCodes.includes('잘못된_선택_범위'));

  const noAction = planSelectionChange(t, [], null);
  assert.equal(noAction.ok, false);
});

// ---------------------------------------------------------------------------
// 이동 계획 / 스냅
// ---------------------------------------------------------------------------

test('planMoveKeyframes: 다중 선택 이동, nextTrack/변경 목록/불변', () => {
  const t = deepFreeze(selTrack());
  const result = planMoveKeyframes(t, {
    selection: ['a', 'c'],
    deltaTime: 0.5,
    deltaValue: 10,
    snap: false,
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, '적용_가능');
  assert.equal(result.changed, true);
  assert.deepEqual(result.selection, ['a', 'c']);
  assert.deepEqual(result.selectionAfter, ['a', 'c']);
  assert.equal(result.changes.length, 2);
  assert.deepEqual(result.changes[0].from, { time: 0, value: 0 });
  assert.deepEqual(result.changes[0].to, { time: 0.5, value: 10 });
  assert.deepEqual(result.changes[1].to, { time: 2.5, value: 60 });
  const moved = result.nextTrack.keyframes.find((k) => k.id === 'a');
  assert.equal(moved.time, 0.5);
  assert.equal(moved.value, 10);
  assert.equal(t.keyframes[0].time, 0);
});

test('planMoveKeyframes: 플레이헤드 스냅(임계값 내)과 임계값 밖', () => {
  const t = selTrack();
  const snapped = planMoveKeyframes(t, {
    selection: ['a', 'b'],
    deltaTime: 1.03,
    playhead: 1.0,
    snapThreshold: 0.05,
  });
  // a: 0 -> 1.03 (플레이헤드 1.0과 0.03 차이) → -0.03 보정 → 1.0
  assert.equal(snapped.ok, true);
  assert.equal(snapped.snap.applied, true);
  assert.equal(snapped.snap.candidateId, 'a');
  assert.equal(snapped.snap.target.type, SNAP_TARGET_TYPES.PLAYHEAD);
  approx(snapped.snap.adjust, -0.03);
  approx(snapped.delta.effectiveTime, 1.0);
  assert.equal(snapped.changes[0].to.time, 1);
  assert.equal(snapped.changes[1].to.time, 2);
  assert.equal(snapped.changes[0].snapped, true);
  assert.equal(snapped.changes[1].snapped, false);

  const far = planMoveKeyframes(t, {
    selection: ['a'],
    deltaTime: 1.2,
    playhead: 1.0,
    snapThreshold: 0.05,
  });
  assert.equal(far.snap.applied, false);
  approx(far.changes[0].to.time, 1.2);
});

test('planMoveKeyframes: 클립 경계 스냅', () => {
  const t = selTrack();
  const result = planMoveKeyframes(t, {
    selection: ['d'],
    deltaTime: 1.97,
    clipRange: { start: 0, end: 5 },
    snapThreshold: 0.05,
    playhead: null,
  });
  // d: 3 -> 4.97, 클립 끝 5와 0.03 차이 → 5로 스냅
  assert.equal(result.snap.applied, true);
  assert.equal(result.snap.target.type, SNAP_TARGET_TYPES.CLIP_END);
  assert.equal(result.changes[0].to.time, 5);
  assert.equal(result.changes[0].clampedTime, false);
});

test('planMoveKeyframes: 다른 키프레임 스냅, 선택된 키프레임은 대상 제외', () => {
  const t = selTrack();
  const result = planMoveKeyframes(t, {
    selection: ['a'],
    deltaTime: 1.97,
    playhead: null,
    snapThreshold: 0.05,
  });
  // a: 0 -> 1.97, 미선택 b(1), c(2), d(3) 중 c(2)와 0.03 차이
  assert.equal(result.snap.applied, true);
  assert.equal(result.snap.target.type, SNAP_TARGET_TYPES.KEYFRAME);
  assert.equal(result.snap.target.id, 'c');
  assert.equal(result.changes[0].to.time, 2);

  // 선택된 키프레임끼리는 스냅 대상이 아님
  const multi = planMoveKeyframes(t, {
    selection: ['a', 'b'],
    deltaTime: 0.97,
    playhead: null,
    snapThreshold: 0.05,
  });
  // a -> 0.97, b -> 1.97: 미선택 c(2)와 0.03 → 스냅 대상은 c
  assert.equal(multi.snap.applied, true);
  assert.equal(multi.snap.target.id, 'c');
  assert.equal(multi.snap.candidateId, 'b');
});

test('planMoveKeyframes: 동일 거리에서 플레이헤드가 키프레임보다 우선', () => {
  const t = selTrack();
  const result = planMoveKeyframes(t, {
    selection: ['a'],
    deltaTime: 1.98,
    playhead: 2,
    snapThreshold: 0.05,
  });
  assert.equal(result.snap.applied, true);
  assert.equal(result.snap.target.type, SNAP_TARGET_TYPES.PLAYHEAD);
  assert.equal(result.changes[0].to.time, 2);
});

test('planMoveKeyframes: snap:false / snap 객체 설정 / 사용자 snapTargets', () => {
  const t = selTrack();
  const off = planMoveKeyframes(t, {
    selection: ['a'],
    deltaTime: 1.99,
    playhead: 2,
    snap: false,
  });
  assert.equal(off.snap.applied, false);
  approx(off.changes[0].to.time, 1.99);

  const onlyPlayhead = planMoveKeyframes(t, {
    selection: ['a'],
    deltaTime: 1.99,
    playhead: 2,
    snap: { keyframes: false, clipBounds: false, threshold: 0.05 },
  });
  assert.equal(onlyPlayhead.snap.applied, true);
  assert.equal(onlyPlayhead.snap.target.type, SNAP_TARGET_TYPES.PLAYHEAD);

  const custom = planMoveKeyframes(t, {
    selection: ['a'],
    deltaTime: 3.49,
    snapTargets: [{ time: 3.5, type: 'marker', id: 'm1' }],
    snapThreshold: 0.02,
  });
  assert.equal(custom.snap.applied, true);
  assert.equal(custom.snap.target.type, 'marker');
  assert.equal(custom.snap.target.id, 'm1');
  assert.equal(custom.changes[0].to.time, 3.5);
});

test('planMoveKeyframes: 클립/속성 범위 클램프와 경고', () => {
  const t = selTrack();
  const result = planMoveKeyframes(t, {
    selection: ['a', 'd'],
    deltaTime: -1,
    deltaValue: -50,
    clipRange: { start: 0, end: 5 },
    snap: false,
  });
  assert.equal(result.ok, true);
  const a = result.changes.find((c) => c.id === 'a');
  const d = result.changes.find((c) => c.id === 'd');
  assert.equal(a.to.time, 0);
  assert.equal(a.clampedTime, true);
  assert.equal(a.to.value, 0);
  assert.equal(a.clampedValue, true);
  assert.equal(d.to.time, 2);
  assert.equal(d.to.value, 25);
  assert.ok(result.reasonCodes.includes('시간_클램프'));
  assert.ok(result.reasonCodes.includes('값_클램프'));
});

test('planMoveKeyframes: 빈 선택/잘못된 이동량/없는 id/변경 없음', () => {
  const t = selTrack();
  const empty = planMoveKeyframes(t, { selection: [], deltaTime: 1 });
  assert.equal(empty.ok, false);
  assert.equal(empty.status, '오류');
  assert.ok(empty.reasonCodes.includes('빈_선택'));

  const badDelta = planMoveKeyframes(t, { selection: ['a'], deltaTime: NaN });
  assert.equal(badDelta.ok, false);
  assert.ok(badDelta.reasonCodes.includes('잘못된_이동량'));

  const missing = planMoveKeyframes(t, { selection: ['zzz', 'a'], deltaTime: 1, snap: false });
  assert.equal(missing.ok, true);
  assert.deepEqual(missing.selection, ['a']);
  assert.ok(missing.reasonCodes.includes('없는_키프레임'));

  const noop = planMoveKeyframes(t, { selection: ['a'], deltaTime: 0, deltaValue: 0 });
  assert.equal(noop.ok, true);
  assert.equal(noop.changed, false);
  assert.equal(noop.status, '변경_없음');
});

test('planMoveKeyframes: 클램프로 같은 시간에 겹친 선택 키프레임 병합', () => {
  const t = track('opacity', [
    { id: 'a', time: 0, value: 10 },
    { id: 'b', time: 1, value: 20 },
  ]);
  const result = planMoveKeyframes(t, {
    selection: ['a', 'b'],
    deltaTime: -1,
    clipRange: { start: 0, end: 5 },
    snap: false,
  });
  // 둘 다 시간 0으로 클램프 → 뒤쪽 b가 병합 우선, a는 사라짐
  assert.equal(result.nextTrack.keyframes.length, 1);
  assert.equal(result.nextTrack.keyframes[0].id, 'b');
  assert.equal(result.nextTrack.keyframes[0].value, 20);
  assert.deepEqual(result.selectionAfter, ['b']);
  assert.ok(result.reasonCodes.includes('중복_시간_병합'));
});

// ---------------------------------------------------------------------------
// 삭제 / 복제 계획
// ---------------------------------------------------------------------------

test('planDeleteKeyframes: 선택 삭제와 결과 트랙', () => {
  const t = deepFreeze(selTrack());
  const result = planDeleteKeyframes(t, { selection: ['b', 'd'] });
  assert.equal(result.ok, true);
  assert.equal(result.status, '적용_가능');
  assert.deepEqual(result.removedIds, ['b', 'd']);
  assert.equal(result.removed[0].from.time, 1);
  assert.equal(result.removed[1].from.value, 75);
  assert.deepEqual(result.nextTrack.keyframes.map((k) => k.id), ['a', 'c']);
  assert.deepEqual(result.selectionAfter, []);
  assert.equal(t.keyframes.length, 4);
});

test('planDeleteKeyframes: 전체 삭제, 빈 선택 오류, 없는 id 경고', () => {
  const t = selTrack();
  const all = planDeleteKeyframes(t, { selection: ['a', 'b', 'c', 'd'] });
  assert.equal(all.ok, true);
  assert.deepEqual(all.nextTrack.keyframes, []);

  const empty = planDeleteKeyframes(t, { selection: [] });
  assert.equal(empty.ok, false);
  assert.ok(empty.reasonCodes.includes('빈_선택'));

  const missing = planDeleteKeyframes(t, { selection: ['zzz'] });
  assert.equal(missing.ok, false);
  assert.ok(missing.reasonCodes.includes('없는_키프레임'));
});

test('planDuplicateKeyframes: 오프셋 복제, 결정적 id, 스타일 보존', () => {
  const t = deepFreeze(track('x', [
    { id: 'a', time: 0, value: 0, interpolation: 'bezier', easing: { x1: 0.2, y1: 0, x2: 0.8, y2: 1 } },
    { id: 'b', time: 1, value: 100, interpolation: 'step' },
  ]));
  const result = planDuplicateKeyframes(t, {
    selection: ['a'],
    offsetTime: 0.5,
    offsetValue: 10,
  });
  assert.equal(result.ok, true);
  assert.equal(result.added.length, 1);
  const copy = result.added[0];
  assert.equal(copy.id, 'a-copy');
  assert.equal(copy.time, 0.5);
  assert.equal(copy.value, 10);
  assert.equal(copy.interpolation, 'bezier');
  assert.equal(copy.easing.x1, 0.2);
  assert.deepEqual(result.selectionAfter, ['a-copy']);
  assert.equal(result.nextTrack.keyframes.length, 3);
  assert.equal(result.changes[0].sourceId, 'a');
  assert.equal(t.keyframes.length, 2);
});

test('planDuplicateKeyframes: 반복 복제 id 충돌 회피와 스타일/클램프', () => {
  const t = track('opacity', [
    { id: 'a', time: 4.9, value: 90 },
    { id: 'a-copy', time: 1, value: 10 },
  ]);
  const result = planDuplicateKeyframes(t, {
    selection: ['a'],
    offsetTime: 1,
    offsetValue: 30,
    clipRange: { start: 0, end: 5 },
  });
  // a-copy가 이미 있으므로 a-copy-2
  assert.equal(result.added[0].id, 'a-copy-2');
  assert.equal(result.added[0].time, 5);
  assert.equal(result.added[0].value, 100);
  assert.equal(result.changes[0].clampedTime, true);
  assert.equal(result.changes[0].clampedValue, true);
  assert.ok(result.reasonCodes.includes('시간_클램프'));
  assert.ok(result.reasonCodes.includes('값_클램프'));
});

test('planDuplicateKeyframes: 오프셋 0이면 동일 시간 병합(복사본 우선)', () => {
  const t = track('opacity', [{ id: 'a', time: 1, value: 40 }]);
  const result = planDuplicateKeyframes(t, { selection: ['a'], offsetTime: 0 });
  assert.equal(result.ok, true);
  assert.equal(result.nextTrack.keyframes.length, 1);
  assert.equal(result.nextTrack.keyframes[0].id, 'a-copy');
  assert.equal(result.nextTrack.keyframes[0].value, 40);
  assert.deepEqual(result.selectionAfter, ['a-copy']);
  assert.ok(result.reasonCodes.includes('중복_시간_병합'));
});

test('planDuplicateKeyframes: 빈 선택/잘못된 오프셋 오류', () => {
  const t = selTrack();
  const empty = planDuplicateKeyframes(t, { selection: [] });
  assert.equal(empty.ok, false);
  assert.ok(empty.reasonCodes.includes('빈_선택'));

  const bad = planDuplicateKeyframes(t, { selection: ['a'], offsetTime: Infinity });
  assert.equal(bad.ok, false);
  assert.ok(bad.reasonCodes.includes('잘못된_복제_오프셋'));
});

// ---------------------------------------------------------------------------
// 통합 디스패처
// ---------------------------------------------------------------------------

test('planKeyframeEdit: select/move/delete/duplicate 라우팅과 미지 명령 오류', () => {
  const t = selTrack();

  const select = planKeyframeEdit(t, { type: 'select', currentSelection: ['a'], action: { type: 'add', ids: ['b'] } });
  assert.equal(select.type, 'select');
  assert.deepEqual(select.selection, ['a', 'b']);

  const direct = planKeyframeEdit(t, { type: 'select', ids: ['c'] });
  assert.deepEqual(direct.selection, ['c']);
  const directClear = planKeyframeEdit(t, { type: 'select', currentSelection: ['c'] });
  assert.deepEqual(directClear.selection, []);

  const move = planKeyframeEdit(t, { type: 'move', selection: ['a'], deltaTime: 1, snap: false });
  assert.equal(move.type, 'move');
  assert.equal(move.changes[0].to.time, 1);

  const del = planKeyframeEdit(t, { type: 'delete', selection: ['a'] });
  assert.equal(del.type, 'delete');
  assert.deepEqual(del.removedIds, ['a']);

  const dup = planKeyframeEdit(t, { type: 'duplicate', selection: ['a'], offsetTime: 0.25 });
  assert.equal(dup.type, 'duplicate');
  assert.equal(dup.added[0].time, 0.25);

  const unknown = planKeyframeEdit(t, { type: 'explode' });
  assert.equal(unknown.ok, false);
  assert.ok(unknown.reasonCodes.includes('알수_없는_편집_명령'));

  const badCommand = planKeyframeEdit(t, null);
  assert.equal(badCommand.ok, false);
  assert.ok(badCommand.reasonCodes.includes('알수_없는_편집_명령'));
});

// ---------------------------------------------------------------------------
// 그래프 에디터 표시 상태
// ---------------------------------------------------------------------------

test('computeGraphView: 값 범위 자동 맞춤과 좌표 변환(반전 포함)', () => {
  const t = track('opacity', [
    { id: 'a', time: 0, value: 20 },
    { id: 'b', time: 2, value: 80 },
  ]);
  const view = computeGraphView(t, { width: 400, height: 200, padding: 20 });
  assert.equal(view.ok, true);
  assert.equal(view.status, '표시_가능');
  assert.equal(view.plot.left, 20);
  assert.equal(view.plot.width, 360);
  assert.equal(view.plot.height, 160);
  // 패딩 포함 자동 범위
  assert.ok(view.valueRange.min < 20);
  assert.ok(view.valueRange.max > 80);
  approx(view.valueRange.min, 20 - (80 - 20) * 0.1);
  approx(view.valueRange.max, 80 + (80 - 20) * 0.1);
  assert.equal(view.autoFit.valueAdjusted, true);

  const [a, b] = view.keyframes;
  assert.equal(a.x, 20);
  assert.equal(b.x, 380);
  assert.ok(a.y > b.y, 'higher value should map to smaller y');
  assert.ok(a.y >= view.plot.top && a.y <= view.plot.bottom);
  assert.ok(b.y >= view.plot.top && b.y <= view.plot.bottom);
  assert.equal(view.timeRange.start, 0);
  assert.equal(view.timeRange.end, 2);
});

test('computeGraphView: 값이 모두 같으면 최소 범위로 확장, 빈 트랙 기본 범위', () => {
  const flat = computeGraphView(track('opacity', [
    { id: 'a', time: 0, value: 50 },
    { id: 'b', time: 2, value: 50 },
  ]), { minValueSpan: 10, valuePaddingRatio: 0 });
  assert.equal(flat.ok, true);
  assert.equal(flat.autoFit.valueExpanded, true);
  assert.equal(flat.valueRange.min, 45);
  assert.equal(flat.valueRange.max, 55);

  const empty = computeGraphView(track('opacity', []));
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.keyframes, []);
  assert.equal(empty.valueRange.max - empty.valueRange.min, 1);
  assert.equal(empty.valueRange.min, 99.5);
  assert.equal(empty.valueRange.max, 100.5);
  assert.equal(empty.timeRange.start, 0);
  assert.ok(empty.timeRange.end > empty.timeRange.start);
});

test('computeGraphView: 명시적 valueRange/timeRange/clipRange 우선', () => {
  const t = track('x', [
    { id: 'a', time: 1, value: 0 },
    { id: 'b', time: 3, value: 100 },
  ]);
  const explicit = computeGraphView(t, {
    valueRange: { min: -50, max: 150 },
    timeRange: { start: 0, end: 4 },
  });
  assert.deepEqual(explicit.valueRange, { min: -50, max: 150 });
  assert.deepEqual(explicit.timeRange, { start: 0, end: 4 });
  assert.equal(explicit.autoFit.valueAdjusted, false);

  const clip = computeGraphView(t, { clipRange: { start: 0, end: 10 } });
  assert.deepEqual(clip.timeRange, { start: 0, end: 10 });
  // 키프레임은 클립 범위 안에 유지
  assert.deepEqual(clip.keyframes.map((k) => k.time), [1, 3]);

  const single = computeGraphView(track('opacity', [{ id: 'a', time: 5, value: 50 }]), {
    minTimeSpan: 0.2,
  });
  assert.equal(single.autoFit.timeExpanded, true);
  approx(single.timeRange.end - single.timeRange.start, 0.2);
  assert.ok(single.timeRange.start <= 5 && single.timeRange.end >= 5);
});

test('computeGraphView: 핸들 표시 여부(선택/전체/숨김, bezier 구간만)', () => {
  const t = track('x', [
    { id: 'a', time: 0, value: 0, interpolation: 'bezier', easing: { x1: 0.25, y1: 0.1, x2: 0.75, y2: 0.9 } },
    { id: 'b', time: 2, value: 100, interpolation: 'linear' },
    { id: 'c', time: 4, value: 50 },
  ]);

  const selected = computeGraphView(t, { selection: ['a'] });
  const [ka, kb, kc] = selected.keyframes;
  assert.equal(ka.selected, true);
  assert.equal(ka.hasHandles.out, true);
  assert.equal(ka.handleVisibility.out, true);
  assert.ok(ka.handles.out !== null);
  assert.equal(ka.handleVisibility.in, false);
  assert.equal(kb.selected, false);
  assert.equal(kb.hasHandles.in, true);
  assert.equal(kb.handleVisibility.in, false);
  assert.equal(kb.handles.in, null);
  assert.equal(kc.hasHandles.in, false);
  assert.equal(selected.handlesVisibleAny, true);

  // 끝 키프레임을 선택하면 들어오는 핸들 표시
  const endSelected = computeGraphView(t, { selection: ['b'] });
  const kbEnd = endSelected.keyframes[1];
  assert.equal(kbEnd.handleVisibility.in, true);
  assert.equal(kbEnd.handleVisibility.out, false);
  assert.equal(kbEnd.handles.out, null);

  const all = computeGraphView(t, { showHandles: 'all' });
  assert.equal(all.keyframes[0].handleVisibility.out, true);
  assert.equal(all.keyframes[1].handleVisibility.in, true);

  const none = computeGraphView(t, { selection: ['a'], showHandles: 'none' });
  assert.equal(none.keyframes[0].handleVisibility.out, false);
  assert.equal(none.keyframes[0].handles.out, null);
  assert.equal(none.handlesVisibleAny, false);

  // 선형 키프레임만 선택하면 표시할 핸들 없음
  const linearSel = computeGraphView(track('opacity', [
    { id: 'a', time: 0, value: 0 },
    { id: 'b', time: 1, value: 100 },
  ]), { selection: ['a'] });
  assert.equal(linearSel.handlesVisibleAny, false);
  assert.equal(linearSel.keyframes[0].handles.out, null);
});

test('computeGraphView: 베지어 핸들 좌표가 제어점(P1/P2)과 일치', () => {
  const handles = { x1: 0.25, y1: 0.1, x2: 0.75, y2: 0.9 };
  const t = track('x', [
    { id: 'a', time: 0, value: 0, interpolation: 'bezier', easing: handles },
    { id: 'b', time: 2, value: 100 },
  ]);
  const view = computeGraphView(t, {
    showHandles: 'all',
    valueRange: { min: -50, max: 150 },
    timeRange: { start: 0, end: 2 },
  });
  const [ka, kb] = view.keyframes;
  // P1 = (0 + 2*0.25, 0 + 100*0.1) = (0.5, 10)
  approx(ka.handles.out.time, 0.5);
  approx(ka.handles.out.value, 10);
  approx(ka.handles.out.x, timeToPixelX(view, 0.5));
  approx(ka.handles.out.y, valueToPixelY(view, 10));
  // P2 = (0 + 2*0.75, 0 + 100*0.9) = (1.5, 90)
  approx(kb.handles.in.time, 1.5);
  approx(kb.handles.in.value, 90);
  approx(kb.handles.in.x, timeToPixelX(view, 1.5));
  approx(kb.handles.in.y, valueToPixelY(view, 90));
});

test('computeGraphView: 베지어 오버슈트를 값 범위 자동 맞춤에 포함', () => {
  const t = track('x', [
    { id: 'a', time: 0, value: 0, interpolation: 'bezier', easing: { x1: 0, y1: 2, x2: 1, y2: 2 } },
    { id: 'b', time: 1, value: 100 },
  ]);
  const withOvershoot = computeGraphView(t, { valuePaddingRatio: 0, minValueSpan: 0.001 });
  assert.ok(withOvershoot.valueRange.max >= 200 - 1e-9);

  const without = computeGraphView(t, {
    valuePaddingRatio: 0,
    minValueSpan: 0.001,
    includeEasingOvershoot: false,
  });
  assert.equal(without.valueRange.max, 100);
});

test('그래프 좌표 헬퍼: 픽셀 <-> 시간/값 왕복 변환', () => {
  const view = computeGraphView(track('opacity', [
    { id: 'a', time: 0, value: 0 },
    { id: 'b', time: 4, value: 100 },
  ]), { width: 500, height: 300, padding: 50, valueRange: { min: 0, max: 100 } });

  assert.equal(timeToPixelX(view, 0), 50);
  assert.equal(timeToPixelX(view, 4), 450);
  assert.equal(valueToPixelY(view, 100), 50);
  assert.equal(valueToPixelY(view, 0), 250);
  approx(pixelXToTime(view, timeToPixelX(view, 1.3)), 1.3, 1e-3);
  approx(pixelYToValue(view, valueToPixelY(view, 37)), 37, 1e-3);
  assert.ok(Number.isNaN(timeToPixelX(view, NaN)));
  assert.ok(Number.isNaN(valueToPixelY(null, 10)));
  assert.ok(Number.isNaN(pixelXToTime({}, 10)));
});

test('computeGraphView: 잘못된 크기/트랙 오류와 선택 없는 id 무시', () => {
  const badSize = computeGraphView(track('opacity', []), { width: 0 });
  assert.equal(badSize.ok, false);
  assert.equal(badSize.status, '오류');
  assert.ok(badSize.reasonCodes.includes('잘못된_크기'));

  const badTrack = computeGraphView({ property: 'nope', keyframes: [] });
  assert.equal(badTrack.ok, false);
  assert.ok(badTrack.reasonCodes.includes('알수_없는_속성'));

  const view = computeGraphView(selTrack(), { selection: ['zzz', 'a'] });
  assert.equal(view.ok, true);
  assert.equal(view.keyframes.filter((k) => k.selected).length, 1);
  assert.equal(view.keyframes[0].selected, true);
});
