import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TEXT_BG_RECIPES, resolveTextBgRecipe, normalizePaddingRatios, normalizePadding,
  normalizeRadiusConfig, normalizeRadius, normalizeTextBgConfig, serializeTextBgConfig,
  deserializeTextBgConfig, measureTextBox, fitBoxToSafeArea, computeTextBackground,
} from '../src/modules/text-bg-rounded-padding-ui.mjs';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('padding ratio scales with fontSize', () => {
  const a = normalizePadding(0.5, 20);
  const b = normalizePadding(0.5, 40);
  assert.deepEqual([a.top, a.right, a.bottom, a.left], [10, 10, 10, 10]);
  close(b.top, a.top * 2);
  close(b.left, a.left * 2);
});

test('padding sides, shorthand, and negative/NaN clamps', () => {
  assert.deepEqual(normalizePaddingRatios({ vertical: 0.2, horizontal: 0.4 }), {
    top: 0.2, right: 0.4, bottom: 0.2, left: 0.4,
  });
  assert.deepEqual(normalizePaddingRatios({ top: -1, right: NaN, bottom: 0, left: 0.3 }), {
    top: 0, right: 0, bottom: 0, left: 0.3,
  });
  const p = normalizePadding({ top: 0.1, bottom: 0.2 }, 100);
  assert.deepEqual([p.top, p.bottom, p.left], [10, 20, 0]);
});

test('radius px and ratio normalize against box min side', () => {
  assert.deepEqual(normalizeRadiusConfig(24), { unit: 'px', value: 24 });
  assert.deepEqual(normalizeRadiusConfig({ ratio: 0.25 }), { unit: 'ratio', value: 0.25 });
  assert.deepEqual(normalizeRadiusConfig('20%'), { unit: 'ratio', value: 0.2 });
  assert.deepEqual(normalizeRadiusConfig('12px'), { unit: 'px', value: 12 });
  const r = normalizeRadius({ unit: 'ratio', value: 0.2 }, { width: 300, height: 100 });
  close(r.px, 20);
  close(r.ratio, 0.2);
  assert.equal(r.clamped, false);
});

test('radius exceeding half box height is clamped', () => {
  const r = normalizeRadius({ unit: 'px', value: 500 }, { width: 300, height: 100 });
  close(r.px, 50);
  close(r.ratio, 0.5);
  assert.equal(r.clamped, true);
  close(r.requestedPx, 500);
});

test('measure single line box adds padding and radius', () => {
  const box = measureTextBox('Hi', { fontSize: 50, padding: 0.4, radius: 10, lineHeight: 1.2 });
  close(box.contentWidth, 2 * 50 * 0.55);
  close(box.width, box.contentWidth + 40);
  close(box.height, 60 + 40);
  assert.equal(box.lineCount, 1);
  close(box.radius.px, 10);
});

test('measure multiline counts lines and height', () => {
  const box = measureTextBox('ab\ncd\nef', { fontSize: 40, padding: 0.5, lineHeight: 1.5 });
  assert.equal(box.lineCount, 3);
  close(box.contentHeight, 3 * 40 * 1.5);
  close(box.height, box.contentHeight + 40);
});

test('measure empty string keeps one line and padding box', () => {
  const box = measureTextBox('', { fontSize: 40, padding: 0.5, radius: 0, lineHeight: 1.25 });
  assert.equal(box.lineCount, 1);
  assert.equal(box.contentWidth, 0);
  close(box.width, 40);
  close(box.height, 50 + 40);
  close(box.radius.px, 0);
});

test('measure wraps at maxWidth and caps content width', () => {
  const box = measureTextBox('abcdefghij', { fontSize: 100, padding: 0, maxWidth: 220, charWidthRatio: 0.5 });
  assert.equal(box.lineCount, 3);
  close(box.contentWidth, 220);
  close(box.width, 220);
});

test('measure padding 0 yields tight box', () => {
  const box = measureTextBox('abc', { fontSize: 20, padding: 0, lineHeight: 1 });
  close(box.width, box.contentWidth);
  close(box.height, 20);
  assert.deepEqual([box.padding.top, box.padding.left], [0, 0]);
});

test('wide chars measure wider than latin', () => {
  const latin = measureTextBox('aaaa', { fontSize: 100, padding: 0 });
  const cjk = measureTextBox('한글한글', { fontSize: 100, padding: 0 });
  close(latin.contentWidth, 4 * 55);
  close(cjk.contentWidth, 4 * 100);
});

test('fit scales box down into safe area proportionally', () => {
  const box = measureTextBox('Hello', { fontSize: 100, padding: 0.5, radius: 30 });
  const fit = fitBoxToSafeArea(box, { safeArea: { x: 0, y: 0, width: 200, height: 1000 } });
  close(fit.scale, 200 / box.width);
  close(fit.width, 200);
  assert.ok(fit.height <= 1000);
  close(fit.fontSize, box.fontSize * fit.scale);
  close(fit.padding.left, box.padding.left * fit.scale);
  close(fit.radius.px, box.radius.px * fit.scale);
  assert.equal(fit.adjusted.scaled, true);
  assert.equal(fit.adjusted.overflow, true);
});

test('fit centers box inside safe area without scaling', () => {
  const box = measureTextBox('Hi', { fontSize: 20, padding: 0.5, radius: 4 });
  const fit = fitBoxToSafeArea(box, { safeArea: { x: 10, y: 20, width: 500, height: 400 } });
  assert.equal(fit.scale, 1);
  close(fit.x, 10 + (500 - fit.width) / 2);
  close(fit.y, 20 + (400 - fit.height) / 2);
  assert.deepEqual(fit.adjusted, {
    scaled: false, movedX: false, movedY: false, moved: false, overflow: false,
  });
});

test('fit clamps requested position and reports movement', () => {
  const box = measureTextBox('Hi', { fontSize: 20, padding: 0.5, radius: 4 });
  const safeArea = { x: 0, y: 0, width: 500, height: 400 };
  const fit = fitBoxToSafeArea(box, { safeArea, position: { x: 490, y: -20 } });
  close(fit.x, 500 - fit.width);
  close(fit.y, 0);
  assert.equal(fit.adjusted.movedX, true);
  assert.equal(fit.adjusted.movedY, true);
  assert.equal(fit.adjusted.moved, true);
  assert.equal(fit.adjusted.scaled, false);
});

test('fit applies inset as inner margin', () => {
  const box = measureTextBox('Hi', { fontSize: 20, padding: 0.5, radius: 4 });
  const fit = fitBoxToSafeArea(box, {
    safeArea: { x: 0, y: 0, width: 500, height: 400 }, inset: 20, position: { x: 0, y: 0 },
  });
  close(fit.x, 20);
  close(fit.y, 20);
});

test('serialize/deserialize round-trips normalized config', () => {
  const cfg = {
    text: 'line1\nline2', fontSize: 36, lineHeight: 1.4, maxWidth: 640,
    padding: { top: 0.2, right: 0.5, bottom: 0.2, left: 0.5 },
    radius: { unit: 'px', value: 18 },
    safeArea: { x: 40, y: 80, width: 1080, height: 1920 },
    position: { x: 100, y: 200 }, inset: 12,
  };
  const json = serializeTextBgConfig(cfg);
  const back = deserializeTextBgConfig(json);
  assert.deepEqual(back, normalizeTextBgConfig(cfg));
  assert.equal(serializeTextBgConfig(back), json);
});

test('deserialize handles malformed and default input', () => {
  assert.equal(deserializeTextBgConfig('{bad'), null);
  assert.equal(deserializeTextBgConfig('[]'), null);
  assert.equal(deserializeTextBgConfig(null), null);
  const cfg = deserializeTextBgConfig('{}');
  assert.equal(cfg.fontSize, 48);
  assert.deepEqual(cfg.padding, { top: 0.35, right: 0.35, bottom: 0.35, left: 0.35 });
  assert.deepEqual(cfg.radius, { unit: 'ratio', value: 0.35 });
});

test('recipes resolve overrides and pill radius clamps to half height', () => {
  const pill = resolveTextBgRecipe('pill', { fontSize: 40, text: 'Tag' });
  const state = computeTextBackground(pill.text, pill);
  assert.ok(TEXT_BG_RECIPES.pill);
  close(state.placement.radius.px, state.box.height / 2);
  assert.equal(state.box.radius.clamped, false);
  assert.throws(() => resolveTextBgRecipe('missing'));
});

test('computed state is JSON round-trippable', () => {
  const state = computeTextBackground('Hello\nWorld', {
    fontSize: 48, padding: 0.4, radius: 20,
    safeArea: { x: 0, y: 0, width: 200, height: 100 }, position: { x: 999, y: 999 },
  });
  const round = JSON.parse(JSON.stringify(state));
  assert.deepEqual(round, state);
  assert.equal(round.placement.adjusted.scaled, true);
  assert.equal(round.placement.adjusted.moved, true);
  assert.ok(round.placement.x >= 0 && round.placement.y >= 0);
  assert.ok(round.placement.x + round.placement.width <= 200 + 1e-9);
  assert.ok(round.placement.y + round.placement.height <= 100 + 1e-9);
});
