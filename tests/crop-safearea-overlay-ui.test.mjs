import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_CROP_SIZE,
  SAFE_AREA_PRESETS,
  resolveAspect,
  normalizeCrop,
  moveCrop,
  resizeCrop,
  intersectionRect,
  rectsOverlap,
  getSafeAreaPreset,
  normalizeSafeAreaName,
  findSafeAreaCollisions,
  createOverlayState,
  serializeOverlayState,
  deserializeOverlayState,
} from '../src/modules/crop-safearea-overlay-ui.mjs';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('normalizeCrop: clamps out-of-bounds and invalid values', () => {
  assert.deepEqual(normalizeCrop({ x: -1, y: -1, w: 2, h: 2 }), { x: 0, y: 0, w: 1, h: 1 });
  assert.deepEqual(normalizeCrop({ x: 0.9, y: 0.9, w: 0.5, h: 0.5 }), { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  assert.deepEqual(normalizeCrop({ x: 0.2, y: 0.2, w: 0, h: 0 }), {
    x: 0.2, y: 0.2, w: MIN_CROP_SIZE, h: MIN_CROP_SIZE,
  });
  assert.deepEqual(normalizeCrop({ x: 'bad', y: NaN, w: Infinity, h: null }), { x: 0, y: 0, w: 1, h: 1 });
  assert.deepEqual(normalizeCrop(null), { x: 0, y: 0, w: 1, h: 1 });
});

test('aspect lock: free, 16:9, 9:16, 1:1 and sourceAspect', () => {
  assert.equal(resolveAspect('free'), null);
  assert.equal(resolveAspect('4:3'), null);
  assert.equal(resolveAspect('16:9', 16 / 9), 1);

  const wide = normalizeCrop({ x: 0, y: 0, w: 1, h: 1 }, { aspect: '16:9' });
  close(wide.w / wide.h, 16 / 9);
  close(wide.w, 1);
  close(wide.y, (1 - 9 / 16) / 2);

  const squareOnWide = normalizeCrop({ x: 0, y: 0, w: 1, h: 1 }, { aspect: '1:1', sourceAspect: 16 / 9 });
  close(squareOnWide.w / squareOnWide.h, 9 / 16);
  close(squareOnWide.h, 1);
  close(squareOnWide.x, (1 - 9 / 16) / 2);

  const vertical = normalizeCrop({ x: 0, y: 0, w: 1, h: 1 }, { aspect: '9:16', sourceAspect: 9 / 16 });
  assert.deepEqual(vertical, { x: 0, y: 0, w: 1, h: 1 });

  const anchored = normalizeCrop({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, { aspect: '1:1', anchor: 'nw' });
  assert.deepEqual(anchored, { x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
});

test('moveCrop keeps size and stays inside frame', () => {
  const c = moveCrop({ x: 0.8, y: 0.8, w: 0.3, h: 0.3 }, 0.5, 0.5);
  assert.deepEqual(c, { x: 0.7, y: 0.7, w: 0.3, h: 0.3 });
  assert.deepEqual(moveCrop(c, -5, -5), { x: 0, y: 0, w: 0.3, h: 0.3 });
});

test('resizeCrop: free resize clamps to frame and min size', () => {
  const grow = resizeCrop({ x: 0.1, y: 0.1, w: 0.4, h: 0.4 }, 'se', 0.9, 0.9);
  assert.deepEqual(grow, { x: 0.1, y: 0.1, w: 0.9, h: 0.9 });
  const shrink = resizeCrop({ x: 0.1, y: 0.1, w: 0.4, h: 0.4 }, 'se', -1, -1);
  close(shrink.w, MIN_CROP_SIZE);
  close(shrink.h, MIN_CROP_SIZE);
  assert.equal(shrink.x, 0.1);
  const nw = resizeCrop({ x: 0.2, y: 0.2, w: 0.6, h: 0.6 }, 'nw', -1, -1);
  assert.deepEqual(nw, { x: 0, y: 0, w: 0.8, h: 0.8 });
});

test('resizeCrop: aspect lock on corner and edge handles', () => {
  const corner = resizeCrop({ x: 0.1, y: 0.1, w: 0.4, h: 0.4 }, 'se', 0.2, 0.2, { aspect: '16:9' });
  close(corner.w / corner.h, 16 / 9);
  assert.equal(corner.x, 0.1);
  assert.equal(corner.y, 0.1);
  assert.ok(corner.x + corner.w <= 1 && corner.y + corner.h <= 1);

  const square = resizeCrop({ x: 0.2, y: 0.2, w: 0.4, h: 0.4 }, 'nw', -1, -1, { aspect: '1:1' });
  close(square.w / square.h, 1);
  close(square.x + square.w, 0.6);
  close(square.y + square.h, 0.6);
  assert.ok(square.x >= 0 && square.y >= 0);

  const edge = resizeCrop({ x: 0.2, y: 0.2, w: 0.4, h: 0.4 }, 'e', 0.2, 0, { aspect: '1:1' });
  close(edge.w / edge.h, 1);
  assert.equal(edge.x, 0.2);
  assert.ok(edge.x + edge.w <= 1 && edge.y >= 0 && edge.y + edge.h <= 1);

  const onWide = resizeCrop({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, 'se', 0.2, 0.2, {
    aspect: '1:1', sourceAspect: 16 / 9,
  });
  close(onWide.w / onWide.h, 9 / 16);
  assert.ok(onWide.x + onWide.w <= 1 && onWide.y + onWide.h <= 1);
});

test('safe area presets: three platforms, aliases, invalid names', () => {
  assert.deepEqual(Object.keys(SAFE_AREA_PRESETS).sort(), ['instagram-reels', 'tiktok', 'youtube-shorts']);
  for (const preset of Object.values(SAFE_AREA_PRESETS)) {
    assert.ok(preset.occluded.length >= 3);
    for (const r of preset.occluded) {
      assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= 1 + 1e-9 && r.y + r.h <= 1 + 1e-9);
    }
  }
  assert.equal(getSafeAreaPreset('Shorts').id, 'youtube-shorts');
  assert.equal(getSafeAreaPreset(' reels ').id, 'instagram-reels');
  assert.equal(getSafeAreaPreset('TikTok').id, 'tiktok');
  assert.equal(getSafeAreaPreset('bogus'), null);
  assert.equal(getSafeAreaPreset(42), null);
  assert.equal(normalizeSafeAreaName('bogus'), 'youtube-shorts');
  assert.equal(normalizeSafeAreaName('bogus', null), null);
  assert.equal(normalizeSafeAreaName(null), null);
});

test('rect overlap: touching edges do not overlap', () => {
  assert.equal(rectsOverlap({ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0, w: 0.5, h: 0.5 }), false);
  assert.equal(rectsOverlap({ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }), true);
  assert.equal(intersectionRect({ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0, w: 0.5, h: 0.5 }), null);
  assert.deepEqual(intersectionRect({ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }), {
    x: 0.25, y: 0.25, w: 0.25, h: 0.25,
  });
});

test('findSafeAreaCollisions detects subtitle/text overlap', () => {
  const elements = [
    { id: 'subtitle', x: 0.1, y: 0.86, w: 0.8, h: 0.08 },
    { id: 'caption', rect: { x: 0.1, y: 0.3, w: 0.2, h: 0.1 } },
    { id: 'empty', x: 0.1, y: 0.3, w: 0, h: 0 },
  ];
  const hits = findSafeAreaCollisions('youtube-shorts', elements);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].elementId, 'subtitle');
  assert.equal(hits[0].occludedId, 'bottom');
  close(hits[0].overlapArea, 0.8 * 0.08);
  close(hits[0].coverage, 1);

  const multi = findSafeAreaCollisions('tiktok', [{ id: 'banner', x: 0, y: 0.72, w: 1, h: 0.12 }]);
  assert.ok(multi.some((c) => c.occludedId === 'bottom'));
  assert.ok(multi.some((c) => c.occludedId === 'left-caption'));
  assert.deepEqual(findSafeAreaCollisions('tiktok', []), []);
  assert.deepEqual(findSafeAreaCollisions('tiktok', [{ id: 'safe', x: 0.1, y: 0.3, w: 0.3, h: 0.1 }]), []);
});

test('findSafeAreaCollisions throws on unknown preset', () => {
  assert.throws(() => findSafeAreaCollisions('nope', []), RangeError);
  assert.throws(() => findSafeAreaCollisions(null, []), RangeError);
});

test('overlay state serialize/deserialize roundtrip', () => {
  const recipe = {
    crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
    aspect: '1:1',
    sourceAspect: 16 / 9,
    safeArea: 'reels',
    showSafeArea: false,
  };
  const state = createOverlayState(recipe);
  assert.equal(state.safeArea, 'instagram-reels');
  assert.equal(state.showCrop, true);
  assert.equal(state.showSafeArea, false);
  const json = serializeOverlayState(state);
  const restored = deserializeOverlayState(json);
  assert.deepEqual(restored, state);
  assert.equal(serializeOverlayState(restored), json);
  close(restored.crop.w / restored.crop.h, 9 / 16);
});

test('overlay state boundary: zero crop, invalid preset, malformed JSON', () => {
  const zero = deserializeOverlayState(JSON.stringify({
    crop: { x: 0, y: 0, w: 0, h: 0 },
    safeArea: 'not-a-preset',
  }));
  assert.equal(zero.crop.w, MIN_CROP_SIZE);
  assert.equal(zero.crop.h, MIN_CROP_SIZE);
  assert.equal(zero.safeArea, 'youtube-shorts');

  const defaults = deserializeOverlayState('{broken json');
  assert.deepEqual(defaults, {
    version: 1,
    crop: { x: 0, y: 0, w: 1, h: 1 },
    aspect: 'free',
    sourceAspect: 1,
    safeArea: 'youtube-shorts',
    showCrop: true,
    showSafeArea: true,
  });

  assert.equal(deserializeOverlayState({ safeArea: null }).safeArea, null);
  assert.equal(deserializeOverlayState({ aspect: '4:3' }).aspect, 'free');
  assert.equal(deserializeOverlayState(null).crop.w, 1);
});
