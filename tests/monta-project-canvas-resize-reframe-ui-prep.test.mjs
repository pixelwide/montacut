import test from 'node:test';
import assert from 'node:assert/strict';
import { SCHEMA_VERSION, RESIZE_MODES, SAFE_KINDS, CANVAS_PRESETS, SAFE_MARGINS, resolveCanvas, safeMarginsFor,
  normalizeRect, normalizeProject, reframeClip, previewCanvasResize, applyCanvasResize, revertCanvasResize,
  serializeResizeUndo, deserializeResizeUndo, runResizeRecipe } from '../src/modules/monta-project-canvas-resize-reframe-ui-prep.mjs';
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} !~= ${b}`);
const proj = (clips, canvas = '16:9') => ({ title: 'demo', canvas, clips });
const full = { id: 'v1', kind: 'video', rect: { x: 0, y: 0, w: 1, h: 1 } };
const aspect = (rect, c) => (rect.w * c.width) / (rect.h * c.height);
const throwsAll = (cases) => { for (const [fn, E] of cases) assert.throws(fn, E); };
test('상수·캔버스 프리셋·커스텀 크기 검증', () => {
  assert.equal(SCHEMA_VERSION, 1); assert.deepEqual([...RESIZE_MODES], ['keep-ratio', 'fit', 'fill']);
  assert.deepEqual([...SAFE_KINDS], ['text', 'subtitle']); assert.equal(SAFE_MARGINS['9:16'].bottom, 0.22);
  assert.deepEqual(CANVAS_PRESETS['16:9'], { width: 1920, height: 1080 });
  assert.deepEqual(CANVAS_PRESETS['9:16'], { width: 1080, height: 1920 });
  assert.deepEqual(resolveCanvas('1:1'), { name: '1:1', width: 1080, height: 1080, aspect: 1 });
  assert.equal(resolveCanvas({ preset: '4:5' }).width, 1080);
  const custom = resolveCanvas({ width: 1280, height: 720 });
  assert.equal(custom.name, 'custom'); near(custom.aspect, 16 / 9);
  assert.deepEqual(safeMarginsFor({ width: 720, height: 1280 }), SAFE_MARGINS['9:16']);
  assert.deepEqual(safeMarginsFor('9:16'), SAFE_MARGINS['9:16']);
  throwsAll([
    [() => resolveCanvas('21:9'), RangeError], [() => resolveCanvas(null), TypeError],
    [() => resolveCanvas({ width: 1920.5, height: 1080 }), TypeError],
    [() => resolveCanvas({ width: 1920, height: '1080' }), TypeError],
    [() => resolveCanvas({ width: 8, height: 1080 }), RangeError],
    [() => resolveCanvas({ width: 1920, height: 20000 }), RangeError],
  ]);
});
test('모드별 16:9 → 9:16 전체 프레임 클립 재배치', () => {
  const from = resolveCanvas('16:9'), to = resolveCanvas('9:16');
  const keep = reframeClip(full, from, to, { mode: 'keep-ratio' });
  near(keep.scale, 1); near(aspect(keep.rect, to), 16 / 9);
  near(keep.rect.w, 1920 / 1080); near(keep.rect.h, 1080 / 1920);
  near(keep.rect.x + keep.rect.w / 2, 0.5); near(keep.rect.y + keep.rect.h / 2, 0.5);
  const fit = reframeClip(full, from, to, { mode: 'fit' });
  near(fit.scale, 1080 / 1920); near(fit.rect.x, 0); near(fit.rect.w, 1); near(aspect(fit.rect, to), 16 / 9);
  near(fit.rect.y, (960 - 303.75) / 1920); near(fit.rect.h, 607.5 / 1920);
  assert.ok(fit.rect.y >= 0 && fit.rect.y + fit.rect.h <= 1);
  const fill = reframeClip(full, from, to, { mode: 'fill' });
  near(fill.scale, 1920 / 1080); near(fill.rect.y, 0); near(fill.rect.h, 1); near(aspect(fill.rect, to), 16 / 9);
  assert.ok(fill.rect.x <= 0 && fill.rect.x + fill.rect.w >= 1);
  near(fill.rect.x + fill.rect.w / 2, 0.5); near(fill.rect.y + fill.rect.h / 2, 0.5);
  const sq = resolveCanvas('1:1'); // 16:9 → 1:1: 기하평균 0.75 / 맞춤 0.5625 / 채우기 1
  near(reframeClip(full, from, sq, { mode: 'keep-ratio' }).scale, 0.75);
  near(reframeClip(full, from, sq, { mode: 'fit' }).scale, 1080 / 1920); near(reframeClip(full, from, sq, { mode: 'fill' }).scale, 1);
});
test('keep-ratio는 정규화 중심 유지, fit은 경계 클램프, fill은 덮음', () => {
  const from = resolveCanvas('16:9'), to = resolveCanvas('9:16');
  const clip = { id: 'c', kind: 'image', rect: { x: 0.7, y: 0.2, w: 0.2, h: 0.2 } };
  const keep = reframeClip(clip, from, to, { mode: 'keep-ratio' });
  near(keep.rect.x + keep.rect.w / 2, 0.8); near(keep.rect.y + keep.rect.h / 2, 0.3); near(aspect(keep.rect, to), aspect(clip.rect, from));
  const edge = { id: 'e', kind: 'video', rect: { x: 0.9, y: 0.9, w: 0.2, h: 0.2 } };
  const fit = reframeClip(edge, from, to, { mode: 'fit' });
  assert.ok(fit.rect.x >= 0 && fit.rect.y >= 0 && fit.rect.x + fit.rect.w <= 1 + 1e-12 && fit.rect.y + fit.rect.h <= 1 + 1e-12);
  const tiny = { id: 't', kind: 'video', rect: { x: 0.4, y: 0.4, w: 0.1, h: 0.1 } };
  const fill = reframeClip(tiny, from, to, { mode: 'fill' });
  assert.ok(fill.rect.x <= 1e-12 && fill.rect.y <= 1e-12);
  assert.ok(fill.rect.x + fill.rect.w >= 1 - 1e-12 && fill.rect.y + fill.rect.h >= 1 - 1e-12);
  near(fill.rect.x + fill.rect.w / 2, 0.5); near(fill.rect.y + fill.rect.h / 2, 0.5);
});
test('자막·텍스트 안전영역 유지, 비디오는 미적용', () => {
  const from = resolveCanvas('16:9'), to = resolveCanvas('9:16'), m = SAFE_MARGINS['9:16'];
  const text = { id: 's1', kind: 'subtitle', rect: { x: 0.4, y: 0.85, w: 0.2, h: 0.1 } };
  const res = reframeClip(text, from, to, { mode: 'keep-ratio' });
  assert.equal(res.safeAdjusted, true);
  assert.ok(res.rect.y >= m.top - 1e-12 && res.rect.y + res.rect.h <= 1 - m.bottom + 1e-12);
  assert.ok(res.rect.x >= m.left - 1e-12 && res.rect.x + res.rect.w <= 1 - m.right + 1e-12);
  const video = { id: 'v', kind: 'video', rect: { x: 0.4, y: 0.85, w: 0.2, h: 0.1 } };
  assert.equal(reframeClip(video, from, to, { mode: 'keep-ratio' }).safeAdjusted, false);
  const huge = { id: 's2', kind: 'text', rect: { x: 0, y: 0, w: 1, h: 1 } };
  const hr = reframeClip(huge, from, to, { mode: 'fill' });
  assert.ok(hr.rect.w <= 1 - m.left - m.right + 1e-12 && hr.rect.h <= 1 - m.top - m.bottom + 1e-12 && hr.safeAdjusted);
});
test('미리보기 전후 값·클립별 모드·원본 불변', () => {
  const project = proj([full, { id: 's1', kind: 'subtitle', rect: { x: 0.3, y: 0.8, w: 0.4, h: 0.1 } }]);
  const prev = previewCanvasResize(project, '9:16', { mode: 'fit', clipModes: { s1: 'keep-ratio' } });
  assert.equal(prev.from.width, 1920); assert.equal(prev.to.height, 1920);
  assert.equal(prev.items.length, 2); assert.equal(prev.changedCount, 2);
  const v = prev.items[0], s = prev.items[1];
  assert.equal(v.mode, 'fit'); assert.equal(s.mode, 'keep-ratio');
  near(v.before.pixels.w, 1920); near(v.before.pixels.h, 1080);
  near(v.after.pixels.w, 1080); near(v.after.pixels.h, 607.5);
  near(s.after.rect.w, 0.4 * 1920 / 1080 * (1080 / 1920) * 1920 / 1080);
  assert.equal(project.clips[0].rect.w, 1);
  throwsAll([[() => previewCanvasResize(project, '9:16', { mode: 'bogus' }), RangeError],
    [() => previewCanvasResize(project, '9:16', { clipModes: null }), TypeError],
    [() => previewCanvasResize(project, '9:16', { clipModes: { s1: 'nope' } }), RangeError]]);
});
test('적용·되돌리기·직렬화 왕복과 불일치 거부', () => {
  const project = proj([full, { id: 's1', kind: 'subtitle', rect: { x: 0.3, y: 0.8, w: 0.4, h: 0.1 } }]);
  const { project: next, undo, preview } = applyCanvasResize(project, '9:16', { mode: 'fill' });
  assert.equal(next.canvas.name, '9:16'); assert.equal(next.title, 'demo');
  assert.deepEqual(next.clips[0].rect, preview.items[0].after.rect);
  assert.deepEqual(project.clips[0].rect, { x: 0, y: 0, w: 1, h: 1 });
  assert.ok(Object.isFrozen(next) && Object.isFrozen(next.clips));
  const json = serializeResizeUndo(undo), parsed = deserializeResizeUndo(json);
  assert.deepEqual(parsed, undo);
  const back = revertCanvasResize(next, parsed);
  assert.equal(back.canvas.name, '16:9');
  assert.deepEqual(back.clips.map((c) => c.rect), project.clips.map((c) => c.rect));
  assert.deepEqual(back.clips.map((c) => c.kind), ['video', 'subtitle']);
  const moved = { ...next, clips: [{ id: 'other', kind: 'video', rect: { x: 0, y: 0, w: 1, h: 1 } }] };
  throwsAll([[() => revertCanvasResize(moved, undo), RangeError], [() => deserializeResizeUndo('{bad'), TypeError],
    [() => deserializeResizeUndo(123), TypeError], [() => deserializeResizeUndo(JSON.stringify({ ...undo, version: 2 })), RangeError],
    [() => deserializeResizeUndo(JSON.stringify({ ...undo, mode: 'x' })), RangeError], [() => deserializeResizeUndo(JSON.stringify({ ...undo, clips: 'x' })), TypeError],
    [() => deserializeResizeUndo(JSON.stringify({ ...undo, clips: [{ id: 'a', rect: { x: 0, y: 0, w: 0, h: 1 } }] })), RangeError],
    [() => deserializeResizeUndo(JSON.stringify({ ...undo, clips: [{ id: 'a', rect: full.rect }, { id: 'a', rect: full.rect }] })), RangeError],
    [() => serializeResizeUndo({ ...undo, clipModes: null }), TypeError]]);
});
test('잘못된 프로젝트·클립 입력 거부', () => {
  assert.deepEqual(normalizeRect({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }), { x: 0.1, y: 0.2, w: 0.3, h: 0.4 });
  const bad = (over) => () => normalizeProject(proj([{ ...full, ...over }]));
  throwsAll([[() => normalizeProject(null), TypeError], [() => normalizeProject({ canvas: '16:9', clips: {} }), TypeError],
    [() => normalizeProject({ canvas: 'bad', clips: [] }), RangeError], [() => normalizeProject(proj([full, full])), RangeError],
    [bad({ id: '' }), TypeError], [bad({ kind: 'audio' }), RangeError], [bad({ rect: { x: 0, y: 0, w: 0, h: 1 } }), RangeError],
    [bad({ rect: { x: NaN, y: 0, w: 1, h: 1 } }), TypeError], [bad({ rect: { x: 0, y: 0, w: '1', h: 1 } }), TypeError],
    [bad({ rect: null }), TypeError], [() => normalizeProject(proj([null])), TypeError],
    [() => reframeClip(full, '16:9', '9:16', { mode: 'zoom' }), RangeError],
    [() => applyCanvasResize(proj([full]), { width: 0, height: 100 }), RangeError]]);
  const empty = applyCanvasResize(proj([]), '9:16', { mode: 'fit' });
  assert.equal(empty.preview.items.length, 0); assert.equal(empty.project.canvas.name, '9:16');
});
test('AI 레시피: 적용·미리보기·모드 별칭·거부', () => {
  const project = proj([full]);
  const applied = runResizeRecipe(project, { type: 'resizeCanvas', canvas: '1:1', mode: 'cover' });
  assert.equal(applied.project.canvas.name, '1:1');
  assert.equal(applied.preview.items[0].mode, 'fill');
  const prev = runResizeRecipe(project, { type: 'resizeCanvas', canvas: { width: 1080, height: 1920 }, mode: 'proportional', op: 'preview' });
  assert.equal(prev.to.name, 'custom'); assert.equal(prev.items[0].mode, 'keep-ratio');
  assert.equal(project.canvas, '16:9');
  throwsAll([[() => runResizeRecipe(project, null), TypeError], [() => runResizeRecipe(project, { type: 'trim', canvas: '1:1' }), TypeError],
    [() => runResizeRecipe(project, { type: 'resizeCanvas' }), TypeError],
    [() => runResizeRecipe(project, { type: 'resizeCanvas', canvas: '1:1', op: 'undo' }), RangeError],
    [() => runResizeRecipe(project, { type: 'resizeCanvas', canvas: '1:1', mode: 'stretch' }), RangeError]]);
});
