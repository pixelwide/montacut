import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLEND_GROUPS,
  BLEND_MODES,
  DEFAULT_BLEND_MODE,
  DEFAULT_OPACITY,
  applyPresetToState,
  applyRecipe,
  cancel,
  commit,
  createBlendOpacityState,
  createPresetStore,
  describeCapabilities,
  deserializePresets,
  getBlendMode,
  listBlendModes,
  normalizeBlendMode,
  normalizeOpacity,
  resolveBlendMode,
  resolveOpacity,
  selectBlendMode,
  setOpacity,
  snapOpacity,
} from '../src/modules/blend-opacity-ui.mjs';

const throwsCode = (fn, code) =>
  assert.throws(fn, (err) => err && err.code === code);

test('카탈로그: 필수 모드와 그룹이 존재한다', () => {
  const ids = BLEND_MODES.map((m) => m.id);
  for (const id of ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'difference']) {
    assert.ok(ids.includes(id), id);
  }
  assert.equal(new Set(ids).size, ids.length);
  const groupIds = new Set(BLEND_GROUPS.map((g) => g.id));
  for (const m of BLEND_MODES) assert.ok(groupIds.has(m.group));
  assert.equal(getBlendMode('multiply').group, 'darken');
  assert.equal(DEFAULT_BLEND_MODE, 'normal');
  assert.equal(getBlendMode('normal').defaultOpacity, DEFAULT_OPACITY);
});

test('카탈로그: 그룹 필터와 알 수 없는 모드 오류', () => {
  const darken = listBlendModes('darken');
  assert.ok(darken.length > 0 && darken.every((m) => m.group === 'darken'));
  throwsCode(() => listBlendModes('nope'), 'UNKNOWN_BLEND_GROUP');
  throwsCode(() => getBlendMode('nope'), 'UNKNOWN_BLEND_MODE');
  throwsCode(() => getBlendMode(null), 'UNKNOWN_BLEND_MODE');
});

test('카탈로그: normalizeBlendMode는 알 수 없는 값을 기본값으로 되돌린다', () => {
  assert.equal(normalizeBlendMode('screen'), 'screen');
  assert.equal(normalizeBlendMode('unknown'), 'normal');
  assert.equal(normalizeBlendMode(undefined, { fallback: 'overlay' }), 'overlay');
  assert.equal(normalizeBlendMode('x', { fallback: 'bad' }), 'normal');
});

test('불투명도: 0~100 정규화와 경계', () => {
  assert.equal(normalizeOpacity(50), 50);
  assert.equal(normalizeOpacity(-10), 0);
  assert.equal(normalizeOpacity(150), 100);
  assert.equal(normalizeOpacity(-0), 0);
  assert.equal(normalizeOpacity(Infinity), 100);
  assert.equal(normalizeOpacity(-Infinity), 0);
});

test('불투명도: NaN·비숫자 입력은 기본값으로 대체', () => {
  assert.equal(normalizeOpacity(NaN), 100);
  assert.equal(normalizeOpacity(undefined), 100);
  assert.equal(normalizeOpacity(null), 100);
  assert.equal(normalizeOpacity('50'), 100);
  assert.equal(normalizeOpacity(NaN, { defaultValue: 80 }), 80);
  assert.equal(normalizeOpacity(NaN, { defaultValue: 999 }), 100);
});

test('불투명도: 슬라이더 단계 스냅', () => {
  assert.equal(snapOpacity(37, { step: 5 }), 35);
  assert.equal(snapOpacity(38, { step: 5 }), 40);
  assert.equal(snapOpacity(103, { step: 5 }), 100);
  assert.equal(snapOpacity(-3, { step: 5 }), 0);
  assert.equal(snapOpacity(12.34, { step: 0.5 }), 12.5);
  assert.equal(snapOpacity(50, { step: 0 }), 50);
  assert.equal(snapOpacity(50, { step: NaN }), 50);
  assert.equal(snapOpacity(NaN, { step: 5 }), 100);
});

test('불투명도: 클립 > 트랙 > 기본값 상속', () => {
  assert.equal(resolveOpacity({ opacity: 30 }, { opacity: 80 }), 30);
  assert.equal(resolveOpacity({}, { opacity: 80 }), 80);
  assert.equal(resolveOpacity(null, { opacity: 80 }), 80);
  assert.equal(resolveOpacity({}, {}), 100);
  assert.equal(resolveOpacity(undefined, undefined), 100);
  assert.equal(resolveOpacity({ opacity: 30, enabled: false }, { opacity: 80 }), 80);
  assert.equal(resolveOpacity({ opacity: 30 }, { opacity: 80, enabled: false }), 30);
  assert.equal(resolveOpacity({ opacity: 30 }, { opacity: 80 }, { step: 5 }), 30);
  assert.equal(resolveOpacity({ opacity: 77 }, { opacity: 80 }, { step: 5 }), 75);
  assert.equal(resolveOpacity({ opacity: NaN }, { opacity: 80 }), 100);
});

test('블렌드 모드 상속: 클립 > 트랙 > 기본값', () => {
  assert.equal(resolveBlendMode({ blendMode: 'screen' }, { blendMode: 'multiply' }), 'screen');
  assert.equal(resolveBlendMode({}, { blendMode: 'multiply' }), 'multiply');
  assert.equal(resolveBlendMode({}, {}), 'normal');
  assert.equal(resolveBlendMode({ blendMode: 'bad' }, { blendMode: 'screen' }), 'normal');
  assert.equal(resolveBlendMode({ blendMode: 'screen', enabled: false }, { blendMode: 'multiply' }), 'multiply');
});

test('프리셋: 추가·조회·삭제', () => {
  const store = createPresetStore();
  const added = store.add({ name: '  스크린 80  ', blendMode: 'screen', opacity: 80 });
  assert.deepEqual(added, { name: '스크린 80', blendMode: 'screen', opacity: 80 });
  assert.equal(store.has('스크린 80'), true);
  assert.deepEqual(store.resolve('스크린 80'), { blendMode: 'screen', opacity: 80 });
  assert.equal(store.remove('스크린 80'), true);
  assert.equal(store.remove('스크린 80'), false);
  assert.equal(store.get('스크린 80'), null);
  throwsCode(() => store.resolve('스크린 80'), 'PRESET_NOT_FOUND');
});

test('프리셋: 이름 충돌 처리(error / suffix)', () => {
  const store = createPresetStore();
  store.add({ name: '어둡게', blendMode: 'multiply', opacity: 70 });
  throwsCode(() => store.add({ name: '어둡게', blendMode: 'darken', opacity: 50 }), 'PRESET_NAME_CONFLICT');
  const suffixed = store.add({ name: '어둡게', blendMode: 'darken', opacity: 50 }, { onConflict: 'suffix' });
  assert.equal(suffixed.name, '어둡게 (2)');
  const again = store.add({ name: '어둡게', blendMode: 'overlay', opacity: 40 }, { onConflict: 'suffix' });
  assert.equal(again.name, '어둡게 (3)');
  assert.equal(store.list().length, 3);
});

test('프리셋: 빈 이름·잘못된 값 거부', () => {
  const store = createPresetStore();
  throwsCode(() => store.add({ name: '', blendMode: 'normal' }), 'INVALID_PRESET_NAME');
  throwsCode(() => store.add({ name: '   ', blendMode: 'normal' }), 'INVALID_PRESET_NAME');
  throwsCode(() => store.add({ name: 'x', blendMode: 'bad' }), 'INVALID_PRESET');
  throwsCode(() => store.add({ name: 'x', blendMode: 'normal', opacity: NaN }), 'INVALID_PRESET');
  throwsCode(() => store.add({ name: 'x', blendMode: 'normal', opacity: '50' }), 'INVALID_PRESET');
  throwsCode(() => createPresetStore([{ name: 'a', blendMode: 'normal' }, { name: 'a', blendMode: 'screen' }]), 'PRESET_NAME_CONFLICT');
});

test('프리셋: 추가 시 불투명도 스냅 및 기본값', () => {
  const store = createPresetStore();
  assert.equal(store.add({ name: '기본' }).opacity, 100);
  assert.equal(store.add({ name: '기본2' }).blendMode, 'normal');
  assert.equal(store.add({ name: '클램프', blendMode: 'screen', opacity: 150 }).opacity, 100);
  assert.equal(store.add({ name: '스냅', blendMode: 'screen', opacity: 77 }).opacity, 77);
});

test('프리셋: 직렬화/역직렬화 왕복', () => {
  const store = createPresetStore();
  store.add({ name: 'A', blendMode: 'multiply', opacity: 60 });
  store.add({ name: 'B', blendMode: 'overlay', opacity: 35 });
  const json = store.serialize();
  const restored = deserializePresets(json);
  assert.deepEqual(restored.list(), store.list());
  assert.deepEqual(restored.resolve('B'), { blendMode: 'overlay', opacity: 35 });
  assert.equal(deserializePresets(restored.serialize()).serialize(), json);
});

test('프리셋: 잘못된 직렬화 입력', () => {
  for (const bad of ['not json', '{}', '{"version":2,"presets":[]}', '{"version":1,"presets":{}}', 'null', '[]']) {
    throwsCode(() => deserializePresets(bad), 'PRESET_SERIALIZATION');
  }
  throwsCode(() => deserializePresets({ version: 1, presets: [{ name: '', blendMode: 'normal' }] }), 'PRESET_SERIALIZATION');
  throwsCode(() => deserializePresets({ version: 1, presets: [{ name: 'x', blendMode: 'bad' }] }), 'PRESET_SERIALIZATION');
  throwsCode(() => deserializePresets({ version: 1, presets: [{ name: 'x', blendMode: 'normal' }, { name: 'x', blendMode: 'screen' }] }), 'PRESET_SERIALIZATION');
});

test('상태: 초기값 정규화와 기본값', () => {
  const s = createBlendOpacityState();
  assert.deepEqual(s.committed, { blendMode: 'normal', opacity: 100 });
  assert.equal(s.preview, s.committed);
  assert.equal(s.dirty, false);
  const s2 = createBlendOpacityState({ blendMode: 'bad', opacity: 999 });
  assert.deepEqual(s2.committed, { blendMode: 'normal', opacity: 100 });
});

test('상태: 선택 변경→미리보기→확정', () => {
  const s0 = createBlendOpacityState();
  const s1 = selectBlendMode(s0, 'multiply');
  assert.notEqual(s1, s0);
  assert.equal(s1.dirty, true);
  assert.deepEqual(s1.preview, { blendMode: 'multiply', opacity: 100 });
  assert.deepEqual(s1.committed, { blendMode: 'normal', opacity: 100 });
  const s2 = setOpacity(s1, 42);
  assert.deepEqual(s2.preview, { blendMode: 'multiply', opacity: 42 });
  const s3 = commit(s2);
  assert.equal(s3.dirty, false);
  assert.deepEqual(s3.committed, { blendMode: 'multiply', opacity: 42 });
  assert.deepEqual(s3.preview, s3.committed);
  assert.equal(commit(s3), s3);
});

test('상태: 취소 시 이전 확정값 복원', () => {
  const s0 = createBlendOpacityState({ blendMode: 'screen', opacity: 80 });
  const s1 = setOpacity(selectBlendMode(s0, 'overlay'), 20);
  const s2 = cancel(s1);
  assert.equal(s2.dirty, false);
  assert.deepEqual(s2.preview, { blendMode: 'screen', opacity: 80 });
  assert.deepEqual(s2.committed, { blendMode: 'screen', opacity: 80 });
  assert.equal(cancel(s2), s2);
});

test('상태: 변경 없음 시 같은 객체 반환', () => {
  const s0 = createBlendOpacityState({ blendMode: 'screen', opacity: 50 });
  assert.equal(selectBlendMode(s0, 'screen'), s0);
  assert.equal(setOpacity(s0, 50), s0);
  assert.equal(setOpacity(s0, 50.4), s0);
  assert.equal(cancel(s0), s0);
  assert.equal(commit(s0), s0);
  const dirty = setOpacity(s0, 60);
  assert.equal(setOpacity(dirty, 60), dirty);
  assert.equal(selectBlendMode(dirty, 'screen'), dirty);
});

test('상태: 값이 확정값으로 되돌아오면 dirty 해제', () => {
  const s0 = createBlendOpacityState({ blendMode: 'screen', opacity: 50 });
  const s1 = setOpacity(s0, 70);
  assert.equal(s1.dirty, true);
  const s2 = setOpacity(s1, 50);
  assert.equal(s2.dirty, false);
  assert.deepEqual(s2.preview, s2.committed);
  assert.equal(commit(s2), s2);
});

test('상태: 불투명도 스냅 및 경계', () => {
  const s0 = createBlendOpacityState();
  const s1 = setOpacity(s0, 77, { step: 5 });
  assert.equal(s1.preview.opacity, 75);
  const s2 = setOpacity(s1, NaN);
  assert.equal(s2.preview.opacity, 100);
  const s3 = setOpacity(s2, -5);
  assert.equal(s3.preview.opacity, 0);
  throwsCode(() => selectBlendMode(s0, 'bad'), 'UNKNOWN_BLEND_MODE');
});

test('상태: 프리셋 적용', () => {
  const store = createPresetStore();
  store.add({ name: '무드', blendMode: 'soft-light', opacity: 65 });
  const s0 = createBlendOpacityState();
  const s1 = applyPresetToState(s0, store.get('무드'));
  assert.deepEqual(s1.preview, { blendMode: 'soft-light', opacity: 65 });
  assert.equal(s1.dirty, true);
  const same = applyPresetToState(s1, store.get('무드'));
  assert.equal(same, s1);
});

test('레시피: 명령 배열 실행과 불변성', () => {
  const store = createPresetStore();
  const state = createBlendOpacityState();
  const { state: s1, presets: p1 } = applyRecipe(
    [
      { type: 'setBlendMode', value: 'multiply' },
      { type: 'setOpacity', value: 77, step: 5 },
      { type: 'addPreset', name: '어둡게 75', blendMode: 'multiply', opacity: 75 },
      { type: 'commit' },
      { type: 'applyPreset', name: '어둡게 75' },
      { type: 'setOpacity', value: 90 },
      { type: 'cancel' },
    ],
    { state, presets: store },
  );
  assert.deepEqual(s1.committed, { blendMode: 'multiply', opacity: 75 });
  assert.deepEqual(s1.preview, s1.committed);
  assert.equal(s1.dirty, false);
  assert.equal(p1.list().length, 1);
  assert.equal(store.list().length, 0);
  assert.equal(state.dirty, false);
});

test('레시피: 잘못된 명령 거부', () => {
  throwsCode(() => applyRecipe('nope'), 'INVALID_RECIPE');
  throwsCode(() => applyRecipe([null]), 'INVALID_RECIPE');
  throwsCode(() => applyRecipe([{ type: 'nope' }]), 'UNKNOWN_RECIPE_COMMAND');
  throwsCode(() => applyRecipe([{ type: 'applyPreset', name: '없음' }]), 'PRESET_NOT_FOUND');
});

test('기능 설명: AI/UI 공용 카탈로그', () => {
  const caps = describeCapabilities();
  assert.equal(caps.defaultBlendMode, 'normal');
  assert.equal(caps.defaultOpacity, 100);
  assert.deepEqual([...caps.opacityRange], [0, 100]);
  assert.ok(caps.modes.length >= 7);
  assert.ok(caps.commands.includes('applyPreset'));
});
