import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANCHORS, DEFAULT_CONFIG, WatermarkValidationError, normalizeRotation, normalizeConfig,
  validateConfig, resetConfig, applyPatch, computeLayout, resolveTiming, overlayStateAt,
  serializeConfig, deserializeConfig, createPresetStore,
} from './watermark-overlay-ui.mjs';
const base = (over = {}) => normalizeConfig({ ...DEFAULT_CONFIG, ...over });
const patch = (cfg, p) => applyPatch(cfg, p).config;
test('defaults, reset and fresh objects', () => {
  const c = normalizeConfig({});
  assert.equal(c.anchor, 'bottom-right');
  assert.deepEqual(resetConfig(), c);
  assert.notEqual(resetConfig().margin, resetConfig().margin);
  const m = normalizeConfig({});
  m.margin.x.value = 0.9; m.timing.mode = 'range'; m.canvas.width = 1;
  assert.deepEqual([DEFAULT_CONFIG.margin.x.value, DEFAULT_CONFIG.timing.mode, DEFAULT_CONFIG.canvas.width], [0.04, 'full', 1920]);
});
test('all nine anchors place overlay correctly', () => {
  const c = base({
    canvas: { width: 1000, height: 800 }, source: { width: 100, height: 50 }, widthRatio: 0.2,
    margin: { x: { value: 0, unit: 'px' }, y: { value: 0, unit: 'px' } },
  });
  const expected = {
    'top-left': [0, 0], 'top-center': [400, 0], 'top-right': [800, 0],
    'middle-left': [0, 350], center: [400, 350], 'middle-right': [800, 350],
    'bottom-left': [0, 700], 'bottom-center': [400, 700], 'bottom-right': [800, 700],
  };
  assert.equal(ANCHORS.length, 9);
  for (const anchor of ANCHORS) {
    const l = computeLayout(patch(c, { anchor }));
    assert.deepEqual(l.rect, { x: expected[anchor][0], y: expected[anchor][1], width: 200, height: 100 }, anchor);
  }
});
test('margin supports px and ratio per axis; center ignores margin', () => {
  const c = base({
    anchor: 'bottom-right', canvas: { width: 1000, height: 800 }, source: { width: 100, height: 50 },
    widthRatio: 0.2, margin: { x: { value: 10, unit: 'px' }, y: { value: 0.05, unit: 'ratio' } },
  });
  assert.deepEqual(computeLayout(c).rect, { x: 790, y: 660, width: 200, height: 100 });
  assert.deepEqual(computeLayout(patch(c, { anchor: 'center' })).rect, { x: 400, y: 350, width: 200, height: 100 });
});
test('widthRatio scales width and preserves source aspect ratio', () => {
  const l = computeLayout(base({ canvas: { width: 1000, height: 800 }, source: { width: 400, height: 100 }, widthRatio: 0.5 }));
  assert.deepEqual([l.rect.width, l.rect.height], [500, 125]);
});
test('out-of-range numbers clamp; rotation normalizes', () => {
  const c = normalizeConfig({
    opacity: 2, widthRatio: 0, rotation: -90,
    margin: { x: { value: 9, unit: 'ratio' }, y: { value: 99999, unit: 'px' } },
    safeArea: { top: -1, right: 2, bottom: 0.1, left: 0.2 },
    timing: { mode: 'range', start: -5, end: 3, fadeIn: -1, fadeOut: 99 },
  });
  assert.deepEqual([c.opacity, c.widthRatio, c.rotation], [1, 0.01, 270]);
  assert.deepEqual([c.margin.x.value, c.margin.y.value], [0.5, 4096]);
  assert.deepEqual(c.safeArea, { top: 0, right: 0.5, bottom: 0.1, left: 0.2 });
  assert.deepEqual([c.timing.start, c.timing.end, c.timing.fadeIn, c.timing.fadeOut], [0, 3, 0, 99]);
  assert.deepEqual([720, 450, -0, 359.5].map(normalizeRotation), [0, 90, 0, 359.5]);
  assert.equal(normalizeConfig({ timing: { mode: 'range', start: 5, end: 2 } }).timing.end, 5);
});
test('invalid shapes, types, enums and unknown keys are rejected', () => {
  assert.deepEqual(validateConfig({}), { ok: true, errors: [] });
  const bad = [
    { anchor: 'nowhere' }, { opacity: NaN }, { opacity: '0.5' }, { widthRatio: Infinity },
    { rotation: '90' }, { margin: { x: { value: 10, unit: 'em' } } },
    { margin: { x: { value: 10, unit: 'px', extra: 1 } } }, { margin: [] },
    { canvas: { width: 0, height: 10 } }, { canvas: { width: 100, height: -1 } },
    { source: { width: 100, height: 'big' } }, { timing: { mode: 'loop' } },
    { timing: { mode: 'range', start: NaN } }, { timing: { mode: 'full', extra: 1 } },
    { safeArea: { top: '0.1' } }, { typo: true },
  ];
  for (const input of bad) {
    assert.equal(validateConfig(input).ok, false, JSON.stringify(input));
    assert.throws(() => normalizeConfig(input), WatermarkValidationError);
  }
  for (const input of [null, [], 'x']) assert.throws(() => normalizeConfig(input), WatermarkValidationError);
  assert.throws(() => normalizeRotation('x'), WatermarkValidationError);
});
test('rotation changes warning bounds but not the anchored rect', () => {
  const l = computeLayout(base({
    canvas: { width: 1000, height: 800 }, source: { width: 200, height: 100 },
    widthRatio: 0.4, anchor: 'center', rotation: 90,
  }));
  assert.deepEqual(l.rect, { x: 300, y: 300, width: 400, height: 200 });
  const close = (a, b) => Math.abs(a - b) < 1e-9;
  assert.ok(close(l.bounds.width, 200) && close(l.bounds.height, 400));
  assert.ok(close(l.bounds.x, 400) && close(l.bounds.y, 200));
  assert.deepEqual(l.warnings, []);
});
test('safe area and canvas overflow warnings', () => {
  const c = base({
    canvas: { width: 1000, height: 800 }, source: { width: 100, height: 100 }, widthRatio: 0.2,
    anchor: 'top-left', margin: { x: { value: 0.1, unit: 'ratio' }, y: { value: 0.1, unit: 'ratio' } },
  });
  const ok = computeLayout(c);
  assert.deepEqual(ok.rect, { x: 100, y: 80, width: 200, height: 200 });
  assert.equal(ok.insideSafeArea, true);
  assert.deepEqual(ok.warnings, []);
  const edge = computeLayout(patch(c, { margin: { x: { value: 0, unit: 'px' }, y: { value: 0, unit: 'px' } } }));
  assert.deepEqual(edge.rect, { x: 0, y: 0, width: 200, height: 200 });
  assert.deepEqual(edge.warnings, ['SAFE_AREA_EXCEEDED']);
  const huge = computeLayout(patch(c, { widthRatio: 1 }));
  assert.equal(huge.insideCanvas, false);
  assert.ok(huge.warnings.includes('CANVAS_OVERFLOW') && huge.warnings.includes('SAFE_AREA_EXCEEDED'));
});
test('layout recomputes on resolution/aspect change without mutating config', () => {
  const c = base({
    canvas: { width: 1920, height: 1080 }, source: { width: 200, height: 100 }, widthRatio: 0.25,
    anchor: 'bottom-right', margin: { x: { value: 0.05, unit: 'ratio' }, y: { value: 0.05, unit: 'ratio' } },
  });
  assert.deepEqual(computeLayout(c).rect, { x: 1344, y: 786, width: 480, height: 240 });
  assert.deepEqual(computeLayout(c, { width: 1080, height: 1920 }).rect, { x: 756, y: 1689, width: 270, height: 135 });
  assert.deepEqual(c.canvas, { width: 1920, height: 1080 });
});
test('timing full mode fades in/out and respects opacity', () => {
  const c = base({ opacity: 0.8, timing: { mode: 'full', start: 0, end: 0, fadeIn: 0.5, fadeOut: 0.5 } });
  assert.deepEqual(resolveTiming(c, 2), { mode: 'full', start: 0, end: 2, fadeIn: 0.5, fadeOut: 0.5, duration: 2 });
  assert.deepEqual(overlayStateAt(c, 2, 0), { visible: false, alpha: 0, opacity: 0.8 });
  assert.deepEqual(overlayStateAt(c, 2, 0.25), { visible: true, alpha: 0.4, opacity: 0.8 });
  assert.deepEqual(overlayStateAt(c, 2, 1), { visible: true, alpha: 0.8, opacity: 0.8 });
  assert.deepEqual(overlayStateAt(c, 2, 1.75), { visible: true, alpha: 0.4, opacity: 0.8 });
  assert.deepEqual(overlayStateAt(c, 2, 2), { visible: false, alpha: 0, opacity: 0.8 });
  assert.ok(Math.abs(resolveTiming(c, 0.7).fadeOut - 0.2) < 1e-9);
});
test('timing range mode hides outside [start, end)', () => {
  const c = base({ opacity: 1, timing: { mode: 'range', start: 1, end: 3, fadeIn: 0.5, fadeOut: 1 } });
  assert.deepEqual(resolveTiming(c, 5), { mode: 'range', start: 1, end: 3, fadeIn: 0.5, fadeOut: 1, duration: 5 });
  assert.deepEqual(overlayStateAt(c, 5, 0.5), { visible: false, alpha: 0, opacity: 1 });
  assert.deepEqual(overlayStateAt(c, 5, 1), { visible: false, alpha: 0, opacity: 1 });
  assert.deepEqual(overlayStateAt(c, 5, 1.25), { visible: true, alpha: 0.5, opacity: 1 });
  assert.deepEqual(overlayStateAt(c, 5, 2), { visible: true, alpha: 1, opacity: 1 });
  assert.deepEqual(overlayStateAt(c, 5, 2.5), { visible: true, alpha: 0.5, opacity: 1 });
  assert.deepEqual(overlayStateAt(c, 5, 3), { visible: false, alpha: 0, opacity: 1 });
  assert.deepEqual(overlayStateAt(c, 5, 4), { visible: false, alpha: 0, opacity: 1 });
});
test('resolveTiming clamps range and fades to duration', () => {
  const c = base({ timing: { mode: 'range', start: 4, end: 10, fadeIn: 5, fadeOut: 5 } });
  assert.deepEqual(resolveTiming(c, 5), { mode: 'range', start: 4, end: 5, fadeIn: 1, fadeOut: 0, duration: 5 });
  const late = patch(c, { timing: { start: 8, end: 9 } });
  assert.deepEqual(resolveTiming(late, 5), { mode: 'range', start: 5, end: 5, fadeIn: 0, fadeOut: 0, duration: 5 });
  for (const d of [0, -1, NaN, '5']) assert.throws(() => resolveTiming(c, d), WatermarkValidationError);
  assert.throws(() => overlayStateAt(c, 5, NaN), WatermarkValidationError);
});
test('serialization roundtrip and bad input', () => {
  const c = normalizeConfig({
    ...DEFAULT_CONFIG, anchor: 'top-center', opacity: 0.35, rotation: 725,
    timing: { mode: 'range', start: 1, end: 4, fadeIn: 0.2, fadeOut: 0.4 },
  });
  assert.deepEqual(deserializeConfig(serializeConfig(c)), c);
  assert.deepEqual(deserializeConfig(JSON.stringify(c)), c);
  for (const bad of ['{oops', 'null', '{"opacity":"x"}', 123]) {
    assert.throws(() => deserializeConfig(bad), WatermarkValidationError);
  }
});
test('preset store save/load/list/remove and snapshot restore', () => {
  const store = createPresetStore();
  const a = base({ opacity: 0.25 });
  const b = base({ anchor: 'top-left' });
  store.save('a', a); store.save('b', b);
  assert.deepEqual(store.list(), ['a', 'b']);
  assert.deepEqual(store.load('a'), a);
  assert.equal(store.has('b'), true);
  assert.equal(store.remove('a'), true);
  assert.deepEqual([store.has('a'), store.list()], [false, ['b']]);
  assert.throws(() => store.load('missing'), WatermarkValidationError);
  assert.throws(() => store.save('', a), WatermarkValidationError);
  assert.throws(() => store.save('bad', { anchor: 'x' }), WatermarkValidationError);
  assert.deepEqual(createPresetStore(store.toJSON()).load('b'), b);
});
test('applyPatch returns inverse that undoes changes', () => {
  const start = normalizeConfig({});
  const { config: next, inverse } = applyPatch(start, {
    anchor: 'top-left', opacity: 0.3, margin: { x: { value: 12, unit: 'px' } },
    timing: { mode: 'range', start: 1, end: 3 }, canvas: { width: 1280, height: 720 },
  });
  assert.equal(next.anchor, 'top-left');
  assert.equal(next.opacity, 0.3);
  assert.deepEqual(next.margin.x, { value: 12, unit: 'px' });
  assert.equal(next.margin.y.value, start.margin.y.value);
  assert.deepEqual([next.timing.mode, next.timing.fadeIn], ['range', start.timing.fadeIn]);
  assert.deepEqual(next.canvas, { width: 1280, height: 720 });
  assert.deepEqual(start.canvas, { width: 1920, height: 1080 });
  const { config: undone, inverse: redo } = applyPatch(next, inverse);
  assert.deepEqual(undone, start);
  assert.deepEqual(applyPatch(undone, redo).config, next);
  assert.deepEqual(applyPatch(start, { opacity: start.opacity }).inverse, {});
  assert.throws(() => applyPatch(start, { anchor: 'bad' }), WatermarkValidationError);
  assert.throws(() => applyPatch(start, null), WatermarkValidationError);
});
test('validateConfig reports errors without mutating input', () => {
  const input = { ...DEFAULT_CONFIG, anchor: 'nope', opacity: 'x', timing: { mode: 'range', start: -1 } };
  const snapshot = JSON.stringify(input);
  const res = validateConfig(input);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('anchor')) && res.errors.some((e) => e.includes('opacity')));
  assert.equal(JSON.stringify(input), snapshot);
});
