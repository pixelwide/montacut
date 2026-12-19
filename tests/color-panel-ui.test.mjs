import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PARAM_KEYS,
  PARAM_LABELS,
  PARAM_SPECS,
  PARAM_RANGES,
  PARAM_DEFAULTS,
  REASONS,
  SCOPES,
  BUILTIN_PRESETS,
  COMPARE_MODES,
  COMPARE_LABELS,
  MAX_PRESET_NAME_LENGTH,
  defaultParams,
  isParamKey,
  validateParam,
  clampParam,
  normalizeParams,
  isNeutralParams,
  createPanelState,
  getCurrentParams,
  selectScope,
  selectClip,
  setParam,
  setParams,
  applyCurrentToGlobal,
  applyCurrentToAllClips,
  resolveEffectiveParams,
  validatePresetName,
  getPreset,
  isPresetNameAvailable,
  applyPreset,
  savePreset,
  resetAll,
  resetParam,
  resetParams,
  resetToActivePreset,
  diffParams,
  diffFromPreset,
  diffStateFromActivePreset,
  isModified,
  valueToSlider,
  getStep,
  sliderToValue,
  nudgeValue,
  formatParamValue,
  parseNumericInput,
  applyNumericInput,
  applySliderPosition,
  planDoubleClickReset,
  planKeyboardParam,
  validateSplitPosition,
  clampSplitPosition,
  createCompareState,
  setCompareMode,
  toggleCompareMode,
  setSplitPosition,
  setBypass,
  toggleBypass,
  resolveCompareView,
  resolveRenderPlan,
} from '../src/modules/color-panel-ui.mjs';

/* ================================================================== */
/* 1. 파라미터 모델                                                     */
/* ================================================================== */

test('파라미터 모델: 7개 키와 라벨/범위/기본값이 정의된다', () => {
  assert.deepEqual(PARAM_KEYS, [
    'exposure',
    'contrast',
    'saturation',
    'temperature',
    'tint',
    'highlights',
    'shadows',
  ]);
  for (const key of PARAM_KEYS) {
    assert.equal(typeof PARAM_LABELS[key], 'string');
    assert.ok(PARAM_LABELS[key].length > 0);
    assert.equal(PARAM_SPECS[key].key, key);
    assert.equal(PARAM_RANGES[key].min, PARAM_SPECS[key].min);
    assert.equal(PARAM_RANGES[key].max, PARAM_SPECS[key].max);
    assert.equal(PARAM_DEFAULTS[key], 0);
    assert.ok(PARAM_SPECS[key].min < 0 && PARAM_SPECS[key].max > 0);
    assert.ok(PARAM_SPECS[key].step > 0);
    assert.ok(PARAM_SPECS[key].fineStep > 0);
    assert.ok(PARAM_SPECS[key].fineStep < PARAM_SPECS[key].step);
  }
  assert.deepEqual(defaultParams(), {
    exposure: 0,
    contrast: 0,
    saturation: 0,
    temperature: 0,
    tint: 0,
    highlights: 0,
    shadows: 0,
  });
});

test('isParamKey: 알려진 키만 허용하고 프로토타입 키는 거부', () => {
  assert.equal(isParamKey('exposure'), true);
  assert.equal(isParamKey('toString'), false);
  assert.equal(isParamKey('__proto__'), false);
  assert.equal(isParamKey(null), false);
  assert.equal(isParamKey(1), false);
});

test('validateParam: 기본 clamp 모드에서 범위 밖 값을 경계로 클램프', () => {
  const hi = validateParam('exposure', 9);
  assert.deepEqual(hi, { ok: true, value: 2, clamped: true, reason: null });
  const lo = validateParam('contrast', -999);
  assert.deepEqual(lo, { ok: true, value: -100, clamped: true, reason: null });
  const mid = validateParam('saturation', 50);
  assert.deepEqual(mid, { ok: true, value: 50, clamped: false, reason: null });
});

test('validateParam: reject 모드에서 범위 밖 값을 거부', () => {
  const hi = validateParam('tint', 100.1, { mode: 'reject' });
  assert.deepEqual(hi, { ok: false, value: null, clamped: false, reason: REASONS.OUT_OF_RANGE });
  const lo = validateParam('shadows', -100.1, { mode: 'reject' });
  assert.equal(lo.ok, false);
  assert.equal(lo.reason, REASONS.OUT_OF_RANGE);
  // 경계값은 포함
  assert.equal(validateParam('tint', 100, { mode: 'reject' }).ok, true);
  assert.equal(validateParam('tint', -100, { mode: 'reject' }).ok, true);
});

test('validateParam: 비숫자/비유한 값과 알 수 없는 키는 항상 거부', () => {
  for (const bad of [NaN, Infinity, -Infinity, '10', null, undefined, {}]) {
    const res = validateParam('exposure', bad);
    assert.equal(res.ok, false);
    assert.equal(res.reason, REASONS.INVALID_VALUE);
  }
  const unknown = validateParam('gamma', 1);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, REASONS.UNKNOWN_PARAM);
});

test('validateParam: 소수 둘째 자리로 반올림하고 -0 을 정규화', () => {
  assert.equal(validateParam('exposure', 0.1234).value, 0.12);
  assert.equal(validateParam('exposure', -0.0001).value, 0);
  assert.ok(Object.is(validateParam('exposure', -0.0001).value, 0));
});

test('clampParam: 항상 클램프 결과를 반환', () => {
  assert.equal(clampParam('highlights', 150).value, 100);
  assert.equal(clampParam('highlights', 150).clamped, true);
  assert.equal(clampParam('unknown', 1).ok, false);
});

test('normalizeParams: 누락 키는 기본값으로 채우고 알 수 없는 키는 무시', () => {
  const res = normalizeParams({ exposure: 1, contrast: 200, gamma: 2 });
  assert.equal(res.ok, true);
  assert.equal(res.params.exposure, 1);
  assert.equal(res.params.contrast, 100);
  assert.equal(res.params.saturation, 0);
  assert.equal('gamma' in res.params, false);
});

test('normalizeParams: reject 모드에서 잘못된 값은 issues 로 보고하고 기본값 유지', () => {
  const res = normalizeParams({ exposure: 99, contrast: 20 }, { mode: 'reject' });
  assert.equal(res.ok, false);
  assert.equal(res.params.exposure, 0);
  assert.equal(res.params.contrast, 20);
  assert.equal(res.issues.length, 1);
  assert.equal(res.issues[0].key, 'exposure');
  assert.equal(res.issues[0].reason, REASONS.OUT_OF_RANGE);
});

test('isNeutralParams: 기본값과 같으면 true, 하나라도 다르면 false', () => {
  assert.equal(isNeutralParams(defaultParams()), true);
  assert.equal(isNeutralParams({ ...defaultParams(), exposure: 0.01 }), false);
  assert.equal(isNeutralParams(null), false);
  assert.equal(isNeutralParams({ exposure: 0 }), false);
});

/* ================================================================== */
/* 2. 패널 상태·적용 범위                                               */
/* ================================================================== */

test('createPanelState: 기본값과 내장 프리셋으로 초기화', () => {
  const state = createPanelState();
  assert.equal(state.scope, 'clip');
  assert.equal(state.clipId, null);
  assert.deepEqual(state.global, defaultParams());
  assert.deepEqual(state.clips, {});
  assert.equal(state.presets.length, BUILTIN_PRESETS.length);
  assert.equal(state.activePresetId, null);
  assert.deepEqual(SCOPES, ['clip', 'global']);
});

test('createPanelState: clipId 지정 시 클립 항목을 자동 등록', () => {
  const state = createPanelState({ clipId: 'c1' });
  assert.equal(state.scope, 'clip');
  assert.equal(state.clipId, 'c1');
  assert.deepEqual(state.clips.c1, defaultParams());
});

test('createPanelState: 잘못된 scope/activePresetId 는 안전하게 정규화', () => {
  const state = createPanelState({
    scope: 'weird',
    activePresetId: 'missing',
    presets: [{ id: 'custom-1', name: '내 프리셋', params: { exposure: 1 } }],
  });
  assert.equal(state.scope, 'clip');
  assert.equal(state.activePresetId, null);
  assert.ok(state.presets.some((p) => p.id === 'custom-1'));
  assert.equal(state.presets.find((p) => p.id === 'custom-1').params.exposure, 1);
});

test('getCurrentParams: 범위별로 올바른 대상 값을 반환', () => {
  const state = createPanelState({
    scope: 'clip',
    clipId: 'c1',
    clips: { c1: { exposure: 0.5 }, c2: { exposure: -0.5 } },
    global: { contrast: 10 },
  });
  assert.equal(getCurrentParams(state).exposure, 0.5);
  const globalState = { ...state, scope: 'global' };
  assert.equal(getCurrentParams(globalState).contrast, 10);
  const noTarget = createPanelState({ scope: 'clip', clipId: null });
  assert.deepEqual(getCurrentParams(noTarget), defaultParams());
});

test('setParam: 클립 범위는 해당 클립에만, 전체 범위는 global 에만 반영', () => {
  const state = createPanelState({ clipId: 'c1', clips: { c2: {} } });
  const r1 = setParam(state, 'exposure', 0.4);
  assert.equal(r1.ok, true);
  assert.equal(r1.state.clips.c1.exposure, 0.4);
  assert.equal(r1.state.clips.c2.exposure, 0);
  assert.equal(r1.state.global.exposure, 0);
  assert.equal(r1.position, 0.6);

  const g = selectScope(state, 'global');
  assert.equal(g.ok, true);
  const r2 = setParam(g.state, 'exposure', 1);
  assert.equal(r2.ok, true);
  assert.equal(r2.state.global.exposure, 1);
  assert.equal(r2.state.clips.c1.exposure, 0);
});

test('setParam: 불변성 유지(원본 state/params 변경 없음)', () => {
  const state = createPanelState({ clipId: 'c1' });
  const snapshot = JSON.stringify(state);
  const res = setParam(state, 'contrast', 25);
  assert.equal(JSON.stringify(state), snapshot);
  assert.notEqual(res.state, state);
  assert.notEqual(res.state.clips, state.clips);
});

test('setParam: 범위 밖은 클램프, reject 모드는 거부하고 상태 유지', () => {
  const state = createPanelState({ clipId: 'c1' });
  const clamped = setParam(state, 'exposure', 5);
  assert.equal(clamped.ok, true);
  assert.equal(clamped.value, 2);
  assert.equal(clamped.clamped, true);
  assert.equal(clamped.state.clips.c1.exposure, 2);

  const rejected = setParam(state, 'exposure', 5, { mode: 'reject' });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, REASONS.OUT_OF_RANGE);
  assert.equal(rejected.state, state);
});

test('setParam: 잘못된 키/값과 클립 미선택 처리', () => {
  const state = createPanelState({ clipId: 'c1' });
  const unknown = setParam(state, 'gamma', 1);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, REASONS.UNKNOWN_PARAM);
  const bad = setParam(state, 'exposure', 'abc');
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, REASONS.INVALID_VALUE);
  const noClip = setParam(createPanelState(), 'exposure', 1);
  assert.equal(noClip.ok, false);
  assert.equal(noClip.reason, REASONS.NO_CLIP_SELECTED);
});

test('setParams: 전부 유효할 때만 원자적으로 반영', () => {
  const state = createPanelState({ clipId: 'c1' });
  const ok = setParams(state, { exposure: 0.5, contrast: 20 });
  assert.equal(ok.ok, true);
  assert.equal(ok.state.clips.c1.exposure, 0.5);
  assert.equal(ok.state.clips.c1.contrast, 20);
  assert.equal(ok.applied.length, 2);

  const bad = setParams(state, { exposure: 0.5, nope: 1 });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, REASONS.UNKNOWN_PARAM);
  assert.equal(bad.state, state);
  assert.equal(bad.state.clips.c1.exposure, 0);
});

test('selectScope/selectClip: 범위 전환과 클립 등록, 잘못된 입력 거부', () => {
  const state = createPanelState({ clipId: 'c1' });
  const invalid = selectScope(state, 'both');
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, REASONS.INVALID_SCOPE);

  const toGlobal = selectScope(state, 'global');
  assert.equal(toGlobal.ok, true);
  assert.equal(toGlobal.state.scope, 'global');

  const noClip = selectScope(createPanelState(), 'clip');
  assert.equal(noClip.ok, false);
  assert.equal(noClip.reason, REASONS.NO_CLIP_SELECTED);

  const picked = selectClip(toGlobal.state, 'c2');
  assert.equal(picked.ok, true);
  assert.equal(picked.state.scope, 'clip');
  assert.equal(picked.state.clipId, 'c2');
  assert.deepEqual(picked.state.clips.c2, defaultParams());
  // 기존 클립 값 보존
  assert.ok(picked.state.clips.c1);
});

test('applyCurrentToGlobal: 현재 클립 값을 전체 값으로 복사', () => {
  const state = setParam(createPanelState({ clipId: 'c1' }), 'temperature', 30).state;
  const res = applyCurrentToGlobal(state);
  assert.equal(res.ok, true);
  assert.equal(res.state.global.temperature, 30);
  assert.equal(res.state.clips.c1.temperature, 30);
  // 원본 불변
  assert.equal(state.global.temperature, 0);
});

test('applyCurrentToAllClips: 현재 값을 모든 기존 클립에 복사', () => {
  let state = createPanelState({ clipId: 'c1', clips: { c2: { exposure: -1 }, c3: {} } });
  state = setParam(state, 'saturation', 40).state;
  const res = applyCurrentToAllClips(state);
  assert.equal(res.ok, true);
  assert.deepEqual([...res.clipIds].sort(), ['c1', 'c2', 'c3']);
  for (const id of ['c1', 'c2', 'c3']) {
    assert.equal(res.state.clips[id].saturation, 40);
  }
  assert.equal(state.clips.c2.saturation, 0);
});

test('resolveEffectiveParams: 클립 값 우선, 없으면 global 사용', () => {
  const state = createPanelState({
    clips: { c1: { exposure: 0.7 } },
    global: { contrast: 15 },
  });
  const clip = resolveEffectiveParams(state, 'c1');
  assert.equal(clip.ok, true);
  assert.equal(clip.source, 'clip');
  assert.equal(clip.params.exposure, 0.7);

  const fallback = resolveEffectiveParams(state, 'c9');
  assert.equal(fallback.source, 'global');
  assert.equal(fallback.params.contrast, 15);
  assert.equal(fallback.params.exposure, 0);
});

/* ================================================================== */
/* 3. 프리셋 연산                                                       */
/* ================================================================== */

test('내장 프리셋은 모두 유효한 이름/범위/중립 기본값을 가진다', () => {
  const ids = new Set();
  for (const preset of BUILTIN_PRESETS) {
    assert.equal(typeof preset.id, 'string');
    assert.equal(ids.has(preset.id), false);
    ids.add(preset.id);
    assert.equal(preset.builtin, true);
    assert.equal(validatePresetName(preset.name).ok, true);
    for (const key of PARAM_KEYS) {
      assert.equal(validateParam(key, preset.params[key]).ok, true, `${preset.id}.${key}`);
    }
  }
  assert.ok(ids.has('neutral'));
  assert.ok(ids.has('warm'));
  assert.ok(ids.has('mono'));
  const neutral = BUILTIN_PRESETS.find((p) => p.id === 'neutral');
  assert.equal(isNeutralParams(neutral.params), true);
});

test('applyPreset: id 또는 이름으로 현재 대상에 적용하고 활성 프리셋 기록', () => {
  const state = createPanelState({ clipId: 'c1' });
  const byId = applyPreset(state, 'warm');
  assert.equal(byId.ok, true);
  assert.equal(byId.state.activePresetId, 'warm');
  assert.equal(byId.state.clips.c1.temperature, 25);
  assert.equal(byId.state.clips.c1.exposure, 0.15);

  const byName = applyPreset(state, '시네마틱');
  assert.equal(byName.ok, true);
  assert.equal(byName.preset.id, 'cinematic');
  assert.equal(byName.state.clips.c1.contrast, 18);
  // 원본 불변
  assert.equal(state.clips.c1.temperature, 0);
});

test('applyPreset: 없는 프리셋은 거부, 전체 범위에도 적용 가능', () => {
  const state = createPanelState({ clipId: 'c1' });
  const missing = applyPreset(state, 'nope');
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, REASONS.PRESET_NOT_FOUND);

  const globalState = selectScope(state, 'global').state;
  const applied = applyPreset(globalState, 'film');
  assert.equal(applied.ok, true);
  assert.equal(applied.state.global.shadows, 15);
  assert.equal(applied.state.clips.c1.shadows, 0);
});

test('validatePresetName: 공백/길이/문자 규칙', () => {
  assert.deepEqual(validatePresetName('  내 필름  '), { ok: true, name: '내 필름', reason: null });
  assert.equal(validatePresetName('').reason, REASONS.EMPTY_NAME);
  assert.equal(validatePresetName('   ').reason, REASONS.EMPTY_NAME);
  assert.equal(validatePresetName(123).reason, REASONS.INVALID_VALUE);
  assert.equal(validatePresetName('a'.repeat(MAX_PRESET_NAME_LENGTH)).ok, true);
  assert.equal(validatePresetName('a'.repeat(MAX_PRESET_NAME_LENGTH + 1)).reason, REASONS.TOO_LONG);
  for (const bad of ['a/b', 'a\\b', 'a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b', 'a\u0001b']) {
    assert.equal(validatePresetName(bad).reason, REASONS.INVALID_CHAR, bad);
  }
});

test('isPresetNameAvailable: 대소문자/공백 무시 중복 판정', () => {
  const state = createPanelState({ clipId: 'c1' });
  const free = isPresetNameAvailable(state, '나만의 색');
  assert.equal(free.available, true);
  assert.equal(free.ok, true);
  const dup = isPresetNameAvailable(state, '  따뜻하게 ');
  assert.equal(dup.available, false);
  assert.equal(dup.existingId, 'warm');
  assert.equal(dup.reason, REASONS.DUPLICATE_NAME);
  const invalid = isPresetNameAvailable(state, '');
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, REASONS.EMPTY_NAME);
});

test('savePreset: 현재 값을 새 사용자 프리셋으로 저장', () => {
  let state = createPanelState({ clipId: 'c1' });
  state = setParams(state, { exposure: 0.3, saturation: 20 }).state;
  const res = savePreset(state, '  내 색  ');
  assert.equal(res.ok, true);
  assert.equal(res.preset.id, 'custom-1');
  assert.equal(res.preset.name, '내 색');
  assert.equal(res.preset.builtin, false);
  assert.equal(res.preset.params.exposure, 0.3);
  assert.equal(res.preset.params.saturation, 20);
  assert.equal(res.state.presets.length, BUILTIN_PRESETS.length + 1);
  // 저장한 프리셋을 다른 클립에 다시 적용 가능(프리셋 목록은 state 에 저장됨)
  const applied = applyPreset(selectClip(res.state, 'c2').state, res.preset.id);
  assert.equal(applied.ok, true);
  assert.equal(applied.state.clips.c2.saturation, 20);
});

test('savePreset: 중복 이름은 overwrite 없이 거부, overwrite 시 갱신', () => {
  let state = createPanelState({ clipId: 'c1' });
  state = setParam(state, 'contrast', 10).state;
  const first = savePreset(state, '테스트');
  assert.equal(first.ok, true);
  const dup = savePreset(setParam(first.state, 'contrast', 30).state, '테스트');
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, REASONS.DUPLICATE_NAME);
  assert.equal(dup.existingId, 'custom-1');

  const updated = savePreset(setParam(first.state, 'contrast', 30).state, '테스트', { overwrite: true });
  assert.equal(updated.ok, true);
  assert.equal(updated.overwritten, true);
  assert.equal(updated.preset.id, 'custom-1');
  assert.equal(updated.preset.params.contrast, 30);
  assert.equal(updated.state.presets.filter((p) => p.name === '테스트').length, 1);
});

test('savePreset: 이름 오류와 대상 없음 처리', () => {
  const state = createPanelState({ clipId: 'c1' });
  assert.equal(savePreset(state, '').reason, REASONS.EMPTY_NAME);
  assert.equal(savePreset(state, 'x'.repeat(30)).reason, REASONS.TOO_LONG);
  assert.equal(savePreset(createPanelState(), '이름').reason, REASONS.NO_CLIP_SELECTED);
});

test('savePreset: 사용자 프리셋 id 는 빈 번호를 재사용', () => {
  let state = createPanelState({ clipId: 'c1' });
  state = savePreset(state, '하나').state;
  state = savePreset(state, '둘').state;
  assert.ok(state.presets.some((p) => p.id === 'custom-1'));
  assert.ok(state.presets.some((p) => p.id === 'custom-2'));
  const stateWithGap = {
    ...state,
    presets: state.presets.filter((p) => p.id !== 'custom-1'),
  };
  const third = savePreset(stateWithGap, '셋');
  assert.equal(third.preset.id, 'custom-1');
});

test('getPreset: id/이름 조회, 없으면 null, 반환은 복사본', () => {
  const state = createPanelState({ clipId: 'c1' });
  const p = getPreset(state, 'warm');
  assert.equal(p.id, 'warm');
  p.params.exposure = 99;
  assert.equal(getPreset(state, 'warm').params.exposure, 0.15);
  assert.equal(getPreset(state, '없음'), null);
  assert.equal(getPreset(state, null), null);
});

test('resetAll: 현재 대상을 기본값으로 초기화하고 활성 프리셋 해제', () => {
  let state = createPanelState({ clipId: 'c1' });
  state = applyPreset(state, 'vivid').state;
  const res = resetAll(state);
  assert.equal(res.ok, true);
  assert.equal(res.state.activePresetId, null);
  assert.deepEqual(res.state.clips.c1, defaultParams());
  assert.equal(res.params.saturation, 0);
});

test('resetParam: 단일 파라미터만 기본값으로 초기화', () => {
  let state = createPanelState({ clipId: 'c1' });
  state = setParams(state, { exposure: 1, contrast: 50 }).state;
  const res = resetParam(state, 'exposure');
  assert.equal(res.ok, true);
  assert.equal(res.value, 0);
  assert.equal(res.position, 0.5);
  assert.equal(res.state.clips.c1.exposure, 0);
  assert.equal(res.state.clips.c1.contrast, 50);
  const bad = resetParam(state, 'gamma');
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, REASONS.UNKNOWN_PARAM);
});

test('resetParams: 부분 초기화(기본값 또는 활성 프리셋 값)', () => {
  let state = createPanelState({ clipId: 'c1' });
  state = applyPreset(state, 'warm').state;
  state = setParams(state, { exposure: 1.5, contrast: 60, tint: 20 }).state;

  const toDefault = resetParams(state, ['exposure', 'contrast']);
  assert.equal(toDefault.ok, true);
  assert.deepEqual(toDefault.resetKeys, ['exposure', 'contrast']);
  assert.equal(toDefault.state.clips.c1.exposure, 0);
  assert.equal(toDefault.state.clips.c1.contrast, 0);
  assert.equal(toDefault.state.clips.c1.tint, 20);

  const toPreset = resetParams(state, ['exposure', 'tint'], { to: 'preset' });
  assert.equal(toPreset.ok, true);
  assert.equal(toPreset.state.clips.c1.exposure, 0.15);
  assert.equal(toPreset.state.clips.c1.tint, 5);
  assert.equal(toPreset.state.clips.c1.contrast, 60);
});

test('resetParams: 빈 목록/알 수 없는 키/활성 프리셋 없음 처리', () => {
  let state = createPanelState({ clipId: 'c1' });
  state = setParam(state, 'contrast', 20).state;
  assert.equal(resetParams(state, []).reason, REASONS.INVALID_VALUE);
  assert.equal(resetParams(state, ['nope']).reason, REASONS.UNKNOWN_PARAM);
  assert.equal(resetParams(state, ['contrast'], { to: 'preset' }).reason, REASONS.NO_ACTIVE_PRESET);
  assert.equal(resetParams(state, ['contrast'], { to: 'other' }).reason, REASONS.INVALID_VALUE);
});

test('resetToActivePreset: 활성 프리셋 값으로 수정 취소', () => {
  let state = createPanelState({ clipId: 'c1' });
  state = applyPreset(state, 'cinematic').state;
  state = setParam(state, 'contrast', 99).state;
  assert.equal(isModified(state), true);
  const res = resetToActivePreset(state);
  assert.equal(res.ok, true);
  assert.equal(res.state.clips.c1.contrast, 18);
  assert.equal(isModified(res.state), false);

  const none = resetToActivePreset(createPanelState({ clipId: 'c1' }));
  assert.equal(none.ok, false);
  assert.equal(none.reason, REASONS.NO_ACTIVE_PRESET);
});

test('diffParams: 파라미터별 차이와 변경 목록 산출', () => {
  const current = { ...defaultParams(), exposure: 0.5, contrast: 10 };
  const diff = diffParams(current, defaultParams());
  assert.equal(diff.ok, true);
  assert.equal(diff.modified, true);
  assert.equal(diff.count, 2);
  assert.deepEqual(diff.changedKeys, ['exposure', 'contrast']);
  const exp = diff.diffs.find((d) => d.key === 'exposure');
  assert.equal(exp.current, 0.5);
  assert.equal(exp.baseline, 0);
  assert.equal(exp.delta, 0.5);
  assert.equal(exp.changed, true);
  assert.equal(exp.label, PARAM_LABELS.exposure);
  const sat = diff.diffs.find((d) => d.key === 'saturation');
  assert.equal(sat.changed, false);
});

test('diffParams: 동일하면 modified=false', () => {
  const diff = diffParams(defaultParams(), defaultParams());
  assert.equal(diff.modified, false);
  assert.equal(diff.count, 0);
  assert.deepEqual(diff.changedKeys, []);
});

test('diffFromPreset: 프리셋 객체/파라미터 객체 모두 허용', () => {
  const warm = BUILTIN_PRESETS.find((p) => p.id === 'warm');
  const same = diffFromPreset({ ...warm.params }, warm);
  assert.equal(same.modified, false);
  const changed = diffFromPreset({ ...warm.params, temperature: 0 }, warm);
  assert.equal(changed.modified, true);
  assert.deepEqual(changed.changedKeys, ['temperature']);
  assert.equal(changed.diffs.find((d) => d.key === 'temperature').delta, -25);
  assert.equal(diffFromPreset(defaultParams(), null).ok, false);
});

test('diffStateFromActivePreset/isModified: 활성 프리셋 또는 기본값 기준 판정', () => {
  let state = createPanelState({ clipId: 'c1' });
  let diff = diffStateFromActivePreset(state);
  assert.equal(diff.modified, false);
  assert.equal(diff.baseline, 'default');
  assert.equal(isModified(state), false);

  state = setParam(state, 'exposure', 0.25).state;
  diff = diffStateFromActivePreset(state);
  assert.equal(diff.modified, true);
  assert.equal(diff.baseline, 'default');
  assert.deepEqual(diff.changedKeys, ['exposure']);

  state = applyPreset(state, 'warm').state;
  assert.equal(isModified(state), false);
  state = setParam(state, 'shadows', 0).state;
  diff = diffStateFromActivePreset(state);
  assert.equal(diff.modified, true);
  assert.equal(diff.baseline, 'preset');
  assert.equal(diff.presetId, 'warm');
  assert.deepEqual(diff.changedKeys, ['shadows']);
  // 프리셋 값으로 되돌리면 수정됨 해제
  state = resetToActivePreset(state).state;
  assert.equal(isModified(state), false);
});

/* ================================================================== */
/* 4. 슬라이더·수치 입력 동기화                                         */
/* ================================================================== */

test('valueToSlider: 범위 끝/중앙 매핑과 클램프', () => {
  assert.equal(valueToSlider('exposure', -2).position, 0);
  assert.equal(valueToSlider('exposure', 0).position, 0.5);
  assert.equal(valueToSlider('exposure', 2).position, 1);
  assert.equal(valueToSlider('contrast', -100).position, 0);
  assert.equal(valueToSlider('contrast', 100).position, 1);

  const high = valueToSlider('contrast', 500);
  assert.equal(high.ok, true);
  assert.equal(high.position, 1);
  assert.equal(high.value, 100);
  assert.equal(high.clamped, true);

  const invalid = valueToSlider('contrast', NaN);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, REASONS.INVALID_VALUE);
  const unknown = valueToSlider('gamma', 1);
  assert.equal(unknown.reason, REASONS.UNKNOWN_PARAM);
});

test('sliderToValue: 위치→값 변환과 스텝 양자화', () => {
  const zero = sliderToValue('exposure', 0.5);
  assert.equal(zero.ok, true);
  assert.equal(zero.value, 0);
  assert.equal(zero.position, 0.5);
  assert.equal(zero.step, 0.1);

  const max = sliderToValue('contrast', 1);
  assert.equal(max.value, 100);
  const min = sliderToValue('contrast', 0);
  assert.equal(min.value, -100);

  const snapped = sliderToValue('contrast', 0.333);
  assert.equal(snapped.value, -33);
  assert.equal(snapped.position, 0.335);

  const fine = sliderToValue('exposure', 0.5123, { fine: true });
  assert.equal(fine.step, 0.01);
  assert.equal(fine.value, 0.05);
  const coarse = sliderToValue('contrast', 0.51, { coarse: true });
  assert.equal(coarse.step, 10);
  assert.equal(coarse.value, 0);
});

test('sliderToValue: 위치 0~1 검증(거부)과 커스텀 step', () => {
  for (const bad of [-0.01, 1.01]) {
    const res = sliderToValue('exposure', bad);
    assert.equal(res.ok, false);
    assert.equal(res.reason, REASONS.OUT_OF_RANGE);
  }
  assert.equal(sliderToValue('exposure', NaN).reason, REASONS.INVALID_VALUE);
  assert.equal(sliderToValue('gamma', 0.5).reason, REASONS.UNKNOWN_PARAM);

  const custom = sliderToValue('exposure', 0.5, { step: 0.5 });
  assert.equal(custom.step, 0.5);
  assert.equal(custom.value, 0);
});

test('getStep: 일반/미세/거친 단계', () => {
  assert.equal(getStep('exposure'), 0.1);
  assert.equal(getStep('exposure', { fine: true }), 0.01);
  assert.equal(getStep('exposure', { coarse: true }), 1);
  assert.equal(getStep('contrast'), 1);
  assert.equal(getStep('contrast', { fine: true }), 0.1);
  assert.equal(getStep('contrast', { coarse: true }), 10);
  assert.equal(getStep('nope'), null);
});

test('nudgeValue: 방향/배수/미세/경계 클램프', () => {
  const up = nudgeValue('contrast', 10, { direction: 1, steps: 2 });
  assert.equal(up.ok, true);
  assert.equal(up.value, 12);
  assert.equal(up.delta, 2);
  assert.equal(up.clamped, false);

  const downFine = nudgeValue('contrast', 10, { direction: -1, fine: true });
  assert.equal(downFine.value, 9.9);
  assert.equal(downFine.delta, -0.1);

  const clamped = nudgeValue('exposure', 1.95, { direction: 1 });
  assert.equal(clamped.value, 2);
  assert.equal(clamped.clamped, true);
  assert.equal(clamped.position, 1);

  assert.equal(nudgeValue('exposure', 0, { direction: 0 }).reason, REASONS.INVALID_VALUE);
  assert.equal(nudgeValue('exposure', 0, { steps: 0 }).reason, REASONS.INVALID_VALUE);
  assert.equal(nudgeValue('nope', 0).reason, REASONS.UNKNOWN_PARAM);
  assert.equal(nudgeValue('exposure', NaN).reason, REASONS.INVALID_VALUE);
});

test('formatParamValue: 부호 포함 표시 문자열', () => {
  assert.equal(formatParamValue('exposure', 0.15), '+0.15');
  assert.equal(formatParamValue('exposure', -0.5), '-0.5');
  assert.equal(formatParamValue('contrast', 25), '+25');
  assert.equal(formatParamValue('contrast', -100), '-100');
  assert.equal(formatParamValue('contrast', 0), '0');
  assert.equal(formatParamValue('contrast', -0.0001), '0');
  assert.equal(formatParamValue('nope', 1), '');
});

test('parseNumericInput: 숫자/문자열 파싱, 잘못된 입력 거부, 범위 클램프/거부', () => {
  assert.equal(parseNumericInput('exposure', '1.25').value, 1.25);
  assert.equal(parseNumericInput('exposure', '+0.5').value, 0.5);
  assert.equal(parseNumericInput('contrast', '-20').value, -20);
  assert.equal(parseNumericInput('contrast', ' 30 ').value, 30);
  assert.equal(parseNumericInput('exposure', '.5').value, 0.5);

  const clamped = parseNumericInput('contrast', '500');
  assert.equal(clamped.ok, true);
  assert.equal(clamped.value, 100);
  assert.equal(clamped.clamped, true);

  const rejected = parseNumericInput('contrast', '500', { mode: 'reject' });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, REASONS.OUT_OF_RANGE);

  for (const bad of ['', '  ', 'abc', '1e2', '1.2.3', '--1', '10px', null, undefined, {}]) {
    const res = parseNumericInput('exposure', bad);
    assert.equal(res.ok, false, String(bad));
    assert.equal(res.reason, REASONS.INVALID_VALUE);
  }
  assert.equal(parseNumericInput('nope', '1').reason, REASONS.UNKNOWN_PARAM);
});

test('applyNumericInput: 수치 입력 반영과 슬라이더 위치 동기화', () => {
  const state = createPanelState({ clipId: 'c1' });
  const res = applyNumericInput(state, 'exposure', '+0.5');
  assert.equal(res.ok, true);
  assert.equal(res.value, 0.5);
  assert.equal(res.position, 0.625);
  assert.equal(res.state.clips.c1.exposure, 0.5);
  assert.equal(res.clamped, false);

  const clamped = applyNumericInput(state, 'contrast', '999');
  assert.equal(clamped.ok, true);
  assert.equal(clamped.value, 100);
  assert.equal(clamped.position, 1);
  assert.equal(clamped.clamped, true);

  const bad = applyNumericInput(state, 'contrast', 'abc');
  assert.equal(bad.ok, false);
  assert.equal(bad.state, state);
  assert.equal(bad.reason, REASONS.INVALID_VALUE);

  const noClip = applyNumericInput(createPanelState(), 'contrast', '10');
  assert.equal(noClip.ok, false);
  assert.equal(noClip.reason, REASONS.NO_CLIP_SELECTED);
});

test('applySliderPosition: 슬라이더 위치 반영과 수치 동기화', () => {
  const state = createPanelState({ clipId: 'c1' });
  const res = applySliderPosition(state, 'contrast', 0.75);
  assert.equal(res.ok, true);
  assert.equal(res.value, 50);
  assert.equal(res.position, 0.75);
  assert.equal(res.state.clips.c1.contrast, 50);

  const bad = applySliderPosition(state, 'contrast', 1.5);
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, REASONS.OUT_OF_RANGE);
  assert.equal(bad.state, state);
});

test('planDoubleClickReset: 파라미터별/전체 초기화 대상 판정', () => {
  const single = planDoubleClickReset('exposure');
  assert.equal(single.ok, true);
  assert.equal(single.target, 'param');
  assert.equal(single.key, 'exposure');
  assert.equal(single.value, 0);
  assert.equal(single.resetAll, false);

  for (const empty of [undefined, null, 'all']) {
    const all = planDoubleClickReset(empty);
    assert.equal(all.ok, true);
    assert.equal(all.target, 'all');
    assert.equal(all.resetAll, true);
    assert.equal(all.key, null);
  }
  const bad = planDoubleClickReset('gamma');
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, REASONS.UNKNOWN_PARAM);
});

test('planKeyboardParam: 방향키 기본 증감과 경계 클램프', () => {
  const up = planKeyboardParam('contrast', 10, { key: 'ArrowUp' });
  assert.equal(up.ok, true);
  assert.equal(up.handled, true);
  assert.equal(up.value, 11);
  assert.equal(up.delta, 1);
  assert.equal(up.clamped, false);

  const left = planKeyboardParam('contrast', 10, { key: 'ArrowLeft' });
  assert.equal(left.value, 9);

  const max = planKeyboardParam('contrast', 100, { key: 'ArrowRight' });
  assert.equal(max.value, 100);
  assert.equal(max.clamped, true);

  const expUp = planKeyboardParam('exposure', 0, { key: 'ArrowUp' });
  assert.equal(expUp.value, 0.1);
  assert.equal(expUp.position, 0.525);
});

test('planKeyboardParam: Shift 거친 증감, Alt 미세 증감', () => {
  const coarse = planKeyboardParam('contrast', 0, { key: 'ArrowUp', shiftKey: true });
  assert.equal(coarse.value, 10);
  const coarseExp = planKeyboardParam('exposure', 0, { key: 'ArrowDown', shiftKey: true });
  assert.equal(coarseExp.value, -1);

  const fine = planKeyboardParam('contrast', 0, { key: 'ArrowUp', altKey: true });
  assert.equal(fine.value, 0.1);
  const fineExp = planKeyboardParam('exposure', 0, { key: 'ArrowUp', altKey: true });
  assert.equal(fineExp.value, 0.01);

  // Alt 가 Shift 보다 우선
  const both = planKeyboardParam('contrast', 0, { key: 'ArrowUp', altKey: true, shiftKey: true });
  assert.equal(both.value, 0.1);
});

test('planKeyboardParam: PageUp/Down, Home/End, Alt+0 리셋', () => {
  const pgUp = planKeyboardParam('contrast', 0, { key: 'PageUp' });
  assert.equal(pgUp.value, 10);
  const pgDown = planKeyboardParam('contrast', 0, { key: 'PageDown' });
  assert.equal(pgDown.value, -10);
  const home = planKeyboardParam('contrast', 20, { key: 'Home' });
  assert.equal(home.value, -100);
  assert.equal(home.position, 0);
  const end = planKeyboardParam('exposure', -1, { key: 'End' });
  assert.equal(end.value, 2);
  assert.equal(end.position, 1);
  const reset = planKeyboardParam('contrast', 55, { key: '0', altKey: true });
  assert.equal(reset.value, 0);
  assert.equal(reset.reset, true);
  assert.equal(reset.handled, true);
});

test('planKeyboardParam: 처리하지 않는 키와 잘못된 입력', () => {
  const unhandled = planKeyboardParam('contrast', 12, { key: 'Enter' });
  assert.equal(unhandled.ok, true);
  assert.equal(unhandled.handled, false);
  assert.equal(unhandled.value, 12);
  assert.equal(unhandled.delta, 0);
  assert.equal(unhandled.reason, REASONS.UNHANDLED_KEY);

  const noEvent = planKeyboardParam('contrast', 12);
  assert.equal(noEvent.handled, false);

  assert.equal(planKeyboardParam('nope', 0, { key: 'ArrowUp' }).reason, REASONS.UNKNOWN_PARAM);
  assert.equal(planKeyboardParam('contrast', NaN, { key: 'ArrowUp' }).reason, REASONS.INVALID_VALUE);
});

/* ================================================================== */
/* 5. 전/후 비교·바이패스                                               */
/* ================================================================== */

test('createCompareState: 기본값과 잘못된 입력 정규화', () => {
  assert.deepEqual(createCompareState(), { mode: 'off', splitPosition: 0.5, bypassed: false });
  assert.deepEqual(createCompareState({ mode: 'split', splitPosition: 0.25, bypassed: true }), {
    mode: 'split',
    splitPosition: 0.25,
    bypassed: true,
  });
  assert.deepEqual(createCompareState({ mode: 'bad', splitPosition: 9, bypassed: 'yes' }), {
    mode: 'off',
    splitPosition: 0.5,
    bypassed: false,
  });
  assert.deepEqual(COMPARE_MODES, ['off', 'split', 'before']);
});

test('validateSplitPosition: 0~1 양 끝 포함 검증', () => {
  assert.deepEqual(validateSplitPosition(0), { ok: true, value: 0, reason: null });
  assert.deepEqual(validateSplitPosition(1), { ok: true, value: 1, reason: null });
  assert.deepEqual(validateSplitPosition(0.5), { ok: true, value: 0.5, reason: null });

  for (const bad of [-0.001, 1.001, 2, -1]) {
    const res = validateSplitPosition(bad);
    assert.equal(res.ok, false);
    assert.equal(res.reason, REASONS.OUT_OF_RANGE);
  }
  for (const bad of [NaN, Infinity, '0.5', null, undefined]) {
    const res = validateSplitPosition(bad);
    assert.equal(res.ok, false);
    assert.equal(res.reason, REASONS.INVALID_VALUE);
  }
});

test('clampSplitPosition: 범위 밖은 클램프, 비숫자는 fallback', () => {
  assert.equal(clampSplitPosition(-2), 0);
  assert.equal(clampSplitPosition(5), 1);
  assert.equal(clampSplitPosition(0.3), 0.3);
  assert.equal(clampSplitPosition(NaN), 0.5);
  assert.equal(clampSplitPosition(NaN, 0.25), 0.25);
});

test('setCompareMode/toggleCompareMode: 모드 설정과 순환 토글', () => {
  let state = createCompareState();
  const bad = setCompareMode(state, 'side');
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, REASONS.INVALID_MODE);
  assert.equal(bad.state, state);

  const set = setCompareMode(state, 'split');
  assert.equal(set.ok, true);
  assert.equal(set.mode, 'split');

  const t1 = toggleCompareMode(createCompareState());
  assert.equal(t1.mode, 'split');
  const t2 = toggleCompareMode(t1.state);
  assert.equal(t2.mode, 'before');
  const t3 = toggleCompareMode(t2.state);
  assert.equal(t3.mode, 'off');
  // 원본 불변
  assert.equal(state.mode, 'off');
});

test('setSplitPosition: 유효하면 반영, 범위 밖/비숫자는 거부하고 상태 유지', () => {
  const state = createCompareState({ mode: 'split', splitPosition: 0.5 });
  const ok = setSplitPosition(state, 0.3);
  assert.equal(ok.ok, true);
  assert.equal(ok.splitPosition, 0.3);
  assert.equal(ok.state.splitPosition, 0.3);

  for (const bad of [-0.1, 1.1]) {
    const res = setSplitPosition(state, bad);
    assert.equal(res.ok, false);
    assert.equal(res.reason, REASONS.OUT_OF_RANGE);
    assert.equal(res.state, state);
  }
  const nan = setSplitPosition(state, NaN);
  assert.equal(nan.ok, false);
  assert.equal(nan.reason, REASONS.INVALID_VALUE);
  // 경계값 허용
  assert.equal(setSplitPosition(state, 0).splitPosition, 0);
  assert.equal(setSplitPosition(state, 1).splitPosition, 1);
});

test('setBypass/toggleBypass: 바이패스 상태 전환', () => {
  const state = createCompareState();
  const on = setBypass(state, true);
  assert.equal(on.ok, true);
  assert.equal(on.bypassed, true);
  assert.equal(on.state.bypassed, true);
  const bad = setBypass(state, 'true');
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, REASONS.INVALID_VALUE);

  const toggled = toggleBypass(state);
  assert.equal(toggled.bypassed, true);
  assert.equal(toggleBypass(toggled.state).bypassed, false);
});

test('resolveCompareView: 모드별 라벨/표시/렌더 적용 판정', () => {
  const off = resolveCompareView(createCompareState({ mode: 'off' }));
  assert.equal(off.label, COMPARE_LABELS.off);
  assert.equal(off.showOriginal, false);
  assert.equal(off.showGraded, true);
  assert.equal(off.showSplit, false);
  assert.equal(off.applyRender, true);
  assert.equal(off.originalRatio, 0);
  assert.equal(off.gradedRatio, 1);

  const before = resolveCompareView(createCompareState({ mode: 'before' }));
  assert.equal(before.label, COMPARE_LABELS.before);
  assert.equal(before.showOriginal, true);
  assert.equal(before.showGraded, false);
  assert.equal(before.applyRender, true);

  const split = resolveCompareView(createCompareState({ mode: 'split', splitPosition: 0.3 }));
  assert.equal(split.label, COMPARE_LABELS.split);
  assert.equal(split.showOriginal, true);
  assert.equal(split.showGraded, true);
  assert.equal(split.showSplit, true);
  assert.equal(split.showDivider, true);
  assert.equal(split.splitPosition, 0.3);
  assert.equal(split.originalRatio, 0.3);
  assert.equal(split.gradedRatio, 0.7);
  assert.equal(split.applyRender, true);
});

test('resolveCompareView: 바이패스가 모든 모드보다 우선하고 렌더 적용을 끈다', () => {
  for (const mode of COMPARE_MODES) {
    const view = resolveCompareView(createCompareState({ mode, splitPosition: 0.4, bypassed: true }));
    assert.equal(view.effectiveMode, 'bypass');
    assert.equal(view.label, COMPARE_LABELS.bypass);
    assert.equal(view.showOriginal, true);
    assert.equal(view.showGraded, false);
    assert.equal(view.showSplit, false);
    assert.equal(view.applyRender, false);
    assert.equal(view.originalRatio, 1);
    assert.equal(view.gradedRatio, 0);
  }
});

test('resolveCompareView: 잘못된 state 도 안전하게 해석', () => {
  const view = resolveCompareView({ mode: 'nope', splitPosition: 9, bypassed: false });
  assert.equal(view.ok, true);
  assert.equal(view.mode, 'off');
  assert.equal(view.splitPosition, 0.5);
  assert.equal(view.label, COMPARE_LABELS.off);
});

test('resolveRenderPlan: 클립/전체 값, 중립, 바이패스 조합', () => {
  let panel = createPanelState({ clipId: 'c1', clips: { c1: {} }, global: { contrast: 20 } });
  const compareOff = createCompareState();

  // 중립 클립 -> 렌더 미적용
  const neutral = resolveRenderPlan(panel, compareOff, 'c1');
  assert.equal(neutral.ok, true);
  assert.equal(neutral.isNeutral, true);
  assert.equal(neutral.applyGrading, false);
  assert.equal(neutral.source, 'clip');
  assert.equal(neutral.label, COMPARE_LABELS.off);

  // 보정된 클립 -> 렌더 적용
  panel = setParam(panel, 'exposure', 0.5).state;
  const graded = resolveRenderPlan(panel, compareOff, 'c1');
  assert.equal(graded.applyGrading, true);
  assert.equal(graded.isNeutral, false);
  assert.equal(graded.params.exposure, 0.5);
  assert.equal(graded.source, 'clip');

  // 클립 값이 없는 클립은 global 값 사용
  const fromGlobal = resolveRenderPlan(panel, compareOff, 'c2');
  assert.equal(fromGlobal.source, 'global');
  assert.equal(fromGlobal.applyGrading, true);
  assert.equal(fromGlobal.params.contrast, 20);
  assert.equal(fromGlobal.params.exposure, 0);

  // 바이패스 -> 렌더 미적용, 중립 파라미터 반환, 라벨 바이패스
  const bypassed = resolveRenderPlan(panel, createCompareState({ bypassed: true }), 'c1');
  assert.equal(bypassed.applyGrading, false);
  assert.equal(bypassed.bypassed, true);
  assert.equal(bypassed.label, COMPARE_LABELS.bypass);
  assert.deepEqual(bypassed.params, defaultParams());

  // 비교 모드 split 은 미리보기만 분할, 렌더는 적용
  const splitPlan = resolveRenderPlan(panel, createCompareState({ mode: 'split', splitPosition: 0.6 }), 'c1');
  assert.equal(splitPlan.applyGrading, true);
  assert.equal(splitPlan.compare.showSplit, true);
  assert.equal(splitPlan.compare.splitPosition, 0.6);
  assert.equal(splitPlan.label, COMPARE_LABELS.split);
});

test('전체 흐름: 프리셋 적용 → 미세 조정 → 저장 → 수정됨 → 초기화 → 렌더 계획', () => {
  let panel = createPanelState({ clipId: 'clip-1' });
  let compare = createCompareState();

  panel = applyPreset(panel, 'warm').state;
  assert.equal(isModified(panel), false);

  const keyPlan = planKeyboardParam('exposure', getCurrentParams(panel).exposure, {
    key: 'ArrowUp',
    altKey: true,
  });
  assert.equal(keyPlan.handled, true);
  panel = setParam(panel, 'exposure', keyPlan.value).state;
  assert.equal(isModified(panel), true);

  const saved = savePreset(panel, '내 따뜻한 색');
  assert.equal(saved.ok, true);
  panel = saved.state;

  const diff = diffFromPreset(getCurrentParams(panel), getPreset(panel, 'warm'));
  assert.deepEqual(diff.changedKeys, ['exposure']);

  const partial = resetParams(panel, ['exposure'], { to: 'preset' });
  assert.equal(partial.ok, true);
  panel = partial.state;
  assert.equal(isModified(panel), false);

  compare = toggleCompareMode(compare).state;
  assert.equal(compare.mode, 'split');
  compare = setSplitPosition(compare, 0.4).state;
  const plan = resolveRenderPlan(panel, compare, 'clip-1');
  assert.equal(plan.applyGrading, true);
  assert.equal(plan.compare.splitPosition, 0.4);

  const bypassed = toggleBypass(compare).state;
  const bypassPlan = resolveRenderPlan(panel, bypassed, 'clip-1');
  assert.equal(bypassPlan.applyGrading, false);
  assert.equal(bypassPlan.label, COMPARE_LABELS.bypass);

  // 모든 state 는 JSON 직렬화 가능
  assert.doesNotThrow(() => JSON.stringify({ panel, compare }));
});
