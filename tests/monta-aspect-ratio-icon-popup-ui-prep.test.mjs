import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASPECT_PRESETS, FIT_MODES, SCHEMA_VERSION,
  aspectStateFromProject, buildAspectPopupModel, createAspectState, deserializeAspectSnapshot,
  deserializeAspectState, effectiveFitMode, exportSettingsFor, listAspectPresets,
  normalizeAspectState, normalizeFitMode, normalizeProjectResolution, previewFrameFor,
  ratioIdFor, ratioOf, resolutionFor, resolveAspectPreset, revertAspectSnapshot,
  runAspectRecipe, selectAspect, serializeAspectSnapshot, serializeAspectState,
  setClipFitMode, setFitMode, setFocusClip, triggerIconFor, validateClipSelections,
} from '../src/modules/monta-aspect-ratio-icon-popup-ui-prep.mjs';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);
const throwsAll = (cases) => {
  for (const [fn, Ctor] of cases) assert.throws(fn, Ctor, fn.toString());
};

test('아이콘 메뉴 팝업 비율 목록: 쇼츠·가로·시네마틱 등', () => {
  const ids = listAspectPresets().map((p) => p.id);
  assert.deepEqual(ids, ['16:9', '9:16', '1:1', '4:5', '21:9', '2.39:1']);
  assert.equal(ASPECT_PRESETS.length, ids.length);
  for (const p of listAspectPresets()) {
    assert.ok(typeof p.glyph === 'string' && p.glyph.length > 0, `${p.id} glyph`);
    assert.ok(typeof p.labelKo === 'string' && p.labelKo.length > 0);
    assert.ok(typeof p.labelEn === 'string' && p.labelEn.length > 0);
    near(p.ratio, ratioOf(p.id));
  }
  assert.equal(resolveAspectPreset('9:16').kind, 'shorts');
  assert.equal(resolveAspectPreset('21:9').kind, 'cinema');
  near(ratioOf('21:9'), 21 / 9); near(ratioOf('2.39:1'), 2.39);
  assert.equal(resolveAspectPreset('2.33:1').id, '21:9');
  assert.equal(resolveAspectPreset('239:100').id, '2.39:1');
  throwsAll([[() => resolveAspectPreset('4:3'), RangeError], [() => resolveAspectPreset(''), RangeError],
    [() => resolveAspectPreset(null), RangeError], [() => resolveAspectPreset(16), RangeError]]);
});

test('비율 → 프로젝트 해상도(짝수 픽셀, 21:9·2.39:1 포함)', () => {
  assert.deepEqual({ ...resolutionFor('16:9', 1920) }, { aspect: '16:9', width: 1920, height: 1080, ratio: 16 / 9 });
  assert.deepEqual({ ...resolutionFor('9:16', 1920) }, { aspect: '9:16', width: 1080, height: 1920, ratio: 9 / 16 });
  assert.deepEqual({ ...resolutionFor('1:1', 1080) }, { aspect: '1:1', width: 1080, height: 1080, ratio: 1 });
  assert.deepEqual({ ...resolutionFor('4:5', 1920) }, { aspect: '4:5', width: 1536, height: 1920, ratio: 4 / 5 });
  const cinema = resolutionFor('21:9', 2520);
  assert.equal(cinema.width, 2520); assert.equal(cinema.height, 1080);
  near(cinema.width / cinema.height, 21 / 9, 1e-3);
  const anamorphic = resolutionFor('2.39:1', 2390);
  assert.equal(anamorphic.width, 2390); assert.equal(anamorphic.height, 1000);
  near(anamorphic.width / anamorphic.height, 2.39, 1e-3);
  for (const p of listAspectPresets()) {
    const r = resolutionFor(p.id, 1920);
    assert.equal(r.width % 2, 0); assert.equal(r.height % 2, 0);
    assert.ok(r.width >= 16 && r.height >= 16 && r.width <= 16384 && r.height <= 16384);
  }
  // 기본 base(프리셋 자체)로도 동작
  assert.equal(resolutionFor('21:9').width, 2520);
  // 잘못된 base는 기본값으로 대체, 범위 밖 base는 클램프
  assert.equal(resolutionFor('16:9', 0).width, 1920);
  assert.equal(resolutionFor('16:9', NaN).width, 1920);
  assert.ok(resolutionFor('16:9', 99999).width <= 16384);
});

test('미리보기 프레임: css aspect-ratio + 뷰포트 contain', () => {
  const f = previewFrameFor('16:9', { width: 1920, height: 1080 });
  assert.equal(f.cssAspectRatio, '1920 / 1080');
  assert.deepEqual({ ...f.px }, { width: 1920, height: 1080 });
  const small = previewFrameFor('9:16', { width: 1080, height: 1920 }, { viewportW: 540, viewportH: 1000 });
  assert.deepEqual({ ...small.px }, { width: 540, height: 960 });
  near(small.ratio, 9 / 16);
  // 비율 변경 시 프레임 비율이 함께 바뀐다
  const a = previewFrameFor('21:9', resolutionFor('21:9'));
  assert.equal(a.glyph, '▬'); assert.equal(a.kind, 'cinema');
  near(a.ratio, 21 / 9);
  throwsAll([[() => previewFrameFor('4:3'), RangeError]]);
});

test('아이콘 클릭 한 번 → 비율·해상도·미리보기 프레임 동시 변경', () => {
  const s0 = createAspectState({ aspect: '16:9' });
  assert.equal(s0.version, SCHEMA_VERSION);
  assert.equal(s0.width, 1920); assert.equal(s0.height, 1080); assert.equal(s0.mode, 'fit');
  const shorts = selectAspect(s0, '9:16');
  assert.equal(shorts.width, 1080); assert.equal(shorts.height, 1920);
  assert.equal(shorts.aspect, '9:16'); assert.equal(shorts.mode, 'fit');
  assert.equal(s0.aspect, '16:9', '원본 상태는 불변');
  const cinema = selectAspect(shorts, '21:9', { base: 2520 });
  assert.equal(cinema.width, 2520); assert.equal(cinema.height, 1080);
  const frame = previewFrameFor(cinema.aspect, { width: cinema.width, height: cinema.height });
  near(frame.width / frame.height, 21 / 9, 1e-3);
  const reverted = selectAspect(cinema, '16:9', { base: 1920 });
  assert.equal(reverted.height, 1080);
  assert.ok(Object.isFrozen(shorts) && Object.isFrozen(shorts.clipSelections));
});

test('클립별 채우기/맞추기 선택과 전역 모드', () => {
  assert.deepEqual([...FIT_MODES], ['fill', 'fit', 'keep-ratio']);
  assert.equal(normalizeFitMode('cover'), 'fill');
  assert.equal(normalizeFitMode('contain'), 'fit');
  assert.equal(normalizeFitMode(undefined), 'fit');
  throwsAll([[() => normalizeFitMode('stretch'), RangeError], [() => normalizeFitMode(3), RangeError]]);
  let s = createAspectState({ aspect: '16:9', mode: 'fit' });
  assert.equal(effectiveFitMode(s, 'c1'), 'fit');
  s = setFitMode(s, 'fill');
  assert.equal(effectiveFitMode(s, 'c1'), 'fill');
  s = setClipFitMode(s, 'c1', 'contain');
  assert.equal(effectiveFitMode(s, 'c1'), 'fit');
  assert.equal(effectiveFitMode(s, 'c2'), 'fill');
  s = setClipFitMode(s, 'c1', 'keep-ratio');
  assert.equal(effectiveFitMode(s, 'c1'), 'keep-ratio');
  s = setClipFitMode(s, 'c1', null);
  assert.equal(effectiveFitMode(s, 'c1'), 'fill', '클립 선택 해제 시 전역 모드');
  throwsAll([[() => setClipFitMode(s, '', 'fill'), TypeError], [() => setClipFitMode(s, 'c1', 'zoom'), RangeError]]);
  assert.deepEqual({ ...validateClipSelections({ ...s, clipSelections: { c1: 'fit' } }, ['c1', 'c2']) }, { c1: 'fit' });
  throwsAll([[() => validateClipSelections({ ...s, clipSelections: { zz: 'fit' } }, ['c1']), RangeError],
    [() => validateClipSelections(s, 'c1'), TypeError]]);
});

test('팝업 렌더 모델: 아이콘 목록·선택 상태·현재 비율 트리거', () => {
  const s = selectAspect(createAspectState({ aspect: '16:9' }), '9:16');
  const model = buildAspectPopupModel(s, { clipIds: ['c1', 'c2'] });
  assert.equal(model.popupTestId, 'aspect-popup'); assert.equal(model.triggerTestId, 'aspect-popup-trigger');
  assert.equal(model.title, '화면 비율');
  assert.equal(model.selectedId, '9:16');
  assert.equal(model.triggerIcon, '▯');
  assert.equal(model.items.length, 6);
  assert.equal(model.items.filter((i) => i.selected).length, 1);
  assert.equal(model.items.find((i) => i.id === '9:16').ariaPressed, true);
  assert.equal(model.items.find((i) => i.id === '21:9').testId, 'aspect-popup-item-21-9');
  assert.equal(model.clips.length, 2);
  assert.equal(model.subtitle, '미리보기 1080×1920');
  assert.equal(model.frame.cssAspectRatio, '1080 / 1920');
  const en = buildAspectPopupModel(s, { language: 'en' });
  assert.equal(en.title, 'Aspect ratio');
  assert.equal(en.items.find((i) => i.id === '21:9').label, '21:9 Cinematic');
  assert.equal(en.subtitle, 'Preview 1080×1920');
  assert.equal(en.clips, null);
  assert.equal(triggerIconFor(s).glyph, '▯');
});

test('저장·재개 직렬화 왕복과 되돌리기', () => {
  let s = createAspectState({ aspect: '16:9' });
  s = selectAspect(s, '2.39:1', { base: 2390 });
  s = setClipFitMode(s, 'c1', 'fill');
  s = setFocusClip(s, 'c1');
  const json = serializeAspectState(s);
  assert.deepEqual(deserializeAspectState(json), s);
  const restored = normalizeAspectState(JSON.parse(json));
  assert.equal(restored.width, 2390); assert.equal(restored.height, 1000);
  assert.equal(restored.clipSelections.c1, 'fill');
  assert.equal(restored.focusClipId, 'c1');
  assert.equal(deserializeAspectState(json).aspect, '2.39:1');

  const prev = createAspectState({ aspect: '16:9' });
  const snapJson = serializeAspectSnapshot(s, prev);
  const snap = deserializeAspectSnapshot(snapJson);
  assert.equal(snap.state.aspect, '2.39:1'); assert.equal(snap.previous.aspect, '16:9');
  const back = revertAspectSnapshot(snap);
  assert.equal(back.aspect, '16:9'); assert.equal(back.height, 1080);
  assert.deepEqual(revertAspectSnapshot(deserializeAspectSnapshot(serializeAspectSnapshot(s, null))), normalizeAspectState(s));
  throwsAll([[() => deserializeAspectState(1), TypeError], [() => deserializeAspectState('{bad'), TypeError],
    [() => deserializeAspectState(JSON.stringify({ ...s, aspect: '4:3' })), RangeError],
    [() => deserializeAspectState(JSON.stringify({ ...s, version: 9 })), RangeError],
    [() => deserializeAspectState(JSON.stringify({ ...s, mode: 'stretch' })), RangeError],
    [() => deserializeAspectSnapshot('{bad'), TypeError],
    [() => deserializeAspectSnapshot(JSON.stringify({ version: 9, state: s })), RangeError],
    [() => deserializeAspectSnapshot(JSON.stringify({ version: 1, state: null })), TypeError],
    [() => revertAspectSnapshot(null), TypeError],
    [() => normalizeAspectState(null), TypeError],
    [() => normalizeProjectResolution({ width: 0, height: 100 }), RangeError],
    [() => normalizeProjectResolution({ width: 1080.5, height: 1080 }), TypeError],
    [() => normalizeProjectResolution({ width: 1080 }), TypeError],
    [() => normalizeProjectResolution('1920x1080'), TypeError]]);
  // 커스텀 해상도 보존(짝수 반올림)
  const odd = normalizeProjectResolution({ width: 1921, height: 1081 });
  assert.equal(odd.width % 2, 0); assert.equal(odd.height % 2, 0);
  const kept = normalizeAspectState({ aspect: '21:9', width: 1440, height: 1080 });
  assert.equal(kept.width, 1440, '명시 해상도는 재계산하지 않고 유지');
});

test('프로젝트 스냅샷에서 상태 복원', () => {
  const s = aspectStateFromProject({ timeline: { sequence: { width: 1080, height: 1920, aspect_ratio: '9:16' } } });
  assert.equal(s.aspect, '9:16'); assert.equal(s.width, 1080); assert.equal(s.height, 1920);
  const inferred = aspectStateFromProject({ timeline: { sequence: { width: 2520, height: 1080, aspect_ratio: '' } } });
  assert.equal(inferred.aspect, '21:9');
  const withMode = aspectStateFromProject({ aspect_fit_mode: 'fill', timeline: { sequence: { width: 1920, height: 1080, aspect_ratio: '16:9' } } });
  assert.equal(withMode.mode, 'fill');
  throwsAll([[() => aspectStateFromProject(null), TypeError],
    [() => aspectStateFromProject({ timeline: {} }), TypeError],
    [() => ratioIdFor(0, 1080), TypeError]]);
  assert.equal(ratioIdFor(1080, 1080), '1:1');
  assert.equal(ratioIdFor(2390, 1000), '2.39:1');
});

test('MP4 export settings 반영', () => {
  const s = selectAspect(createAspectState({ aspect: '16:9' }), '9:16');
  const es = exportSettingsFor(s, { format: 'mov', fps: 24, bitrateMbps: 8 });
  assert.deepEqual({ ...es }, { format: 'mov', aspect: '9:16', width: 1080, height: 1920, fps: 24, bitrateMbps: 8, fitMode: 'fit', clipSelections: {} });
  const def = exportSettingsFor(s);
  assert.equal(def.format, 'mp4'); assert.equal(def.fps, 30); assert.equal(def.bitrateMbps, 16);
  assert.equal(exportSettingsFor(s, { format: 'avi' }).format, 'mp4', '지원하지 않는 포맷은 mp4');
  assert.equal(exportSettingsFor(s, { fps: 999 }).fps, 120);
  throwsAll([[() => exportSettingsFor(s, 'mp4'), TypeError]]);
});

test('AI 레시피: 적용·상태 조회·거부', () => {
  const s0 = createAspectState({ aspect: '16:9' });
  const res = runAspectRecipe(s0, { type: 'setAspect', aspect: '9:16', mode: 'fill', clipSelections: { c1: 'fit' }, fps: 24 });
  assert.equal(res.state.aspect, '9:16'); assert.equal(res.state.width, 1080); assert.equal(res.state.height, 1920);
  assert.equal(res.state.mode, 'fill');
  assert.equal(res.state.clipSelections.c1, 'fit');
  assert.deepEqual({ ...res.resolution }, { width: 1080, height: 1920 });
  assert.equal(res.frame.kind, 'shorts');
  assert.equal(res.exportSettings.aspect, '9:16'); assert.equal(res.exportSettings.fps, 24);
  assert.equal(res.popup.selectedId, '9:16');
  assert.equal(res.previous.aspect, '16:9');
  assert.equal(s0.aspect, '16:9', '원본 상태 불변');
  const withSnap = runAspectRecipe(s0, { type: 'setAspect', aspect: '21:9', previous: true });
  const back = revertAspectSnapshot(deserializeAspectSnapshot(withSnap.snapshot));
  assert.equal(back.aspect, '16:9');
  const stateOnly = runAspectRecipe(s0, { type: 'setAspect', aspect: '1:1', op: 'state' });
  assert.equal(stateOnly.state.aspect, '1:1'); assert.equal(stateOnly.state.width, 1920);
  assert.equal(stateOnly.state.height, 1920, '1:1은 현재 긴 쪽 길이를 유지');
  assert.equal(stateOnly.popup, undefined);
  const focus = runAspectRecipe(s0, { type: 'setAspect', aspect: '4:5', focusClipId: 'c9' });
  assert.equal(focus.state.focusClipId, 'c9');
  assert.equal(focus.popup.clips, null);
  throwsAll([[() => runAspectRecipe(s0, null), TypeError],
    [() => runAspectRecipe(s0, { type: 'trim', aspect: '1:1' }), TypeError],
    [() => runAspectRecipe(s0, { type: 'setAspect', aspect: 4 }), RangeError],
    [() => runAspectRecipe(s0, { type: 'setAspect', aspect: '4:3' }), RangeError],
    [() => runAspectRecipe(s0, { type: 'setAspect', aspect: '9:16', op: 'undo' }), RangeError],
    [() => runAspectRecipe(s0, { type: 'setAspect', aspect: '9:16', mode: 'stretch' }), RangeError],
    [() => runAspectRecipe(s0, { type: 'setAspect', aspect: '9:16', clipSelections: 'c1' }), TypeError],
    [() => runAspectRecipe(s0, { type: 'setAspect', aspect: '9:16', clipSelections: { c1: 'zoom' } }), RangeError]]);
  const noop = runAspectRecipe(s0, { type: 'setAspect' });
  assert.equal(noop.state.aspect, '16:9', 'aspect 미지정은 현재 상태 유지');
  // 레시피는 결정적이다
  const a = runAspectRecipe(s0, { type: 'setAspect', aspect: '2.39:1', base: 2390, mode: 'fill' });
  const b = runAspectRecipe(s0, { type: 'setAspect', aspect: '2.39:1', base: 2390, mode: 'fill' });
  assert.deepEqual(a.state, b.state); assert.deepEqual(a.frame, b.frame);
});
