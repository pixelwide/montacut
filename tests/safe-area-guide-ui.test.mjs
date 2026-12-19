import test from 'node:test';
import assert from 'node:assert/strict';

import {
  STATE_VERSION,
  OVERLAY_KINDS,
  SAFE_KINDS,
  DISPLAY_MODES,
  COLOR_TOKENS,
  PLATFORM_PRESETS,
  createOverlayState,
  normalizeOverlayState,
  getVisibleKinds,
  setOverlayEnabled,
  toggleOverlay,
  setActiveOverlay,
  setDisplayMode,
  setOpacity,
  setColorToken,
  setMarginPercent,
  setPlatform,
  serializeState,
  restoreState,
  applyOverlayRecipe,
  describeOverlayCatalog,
  describeAspect,
  normalizeCanvasSize,
  computePreviewFrame,
  computeOverlayGeometry,
  detectOcclusions,
} from '../src/modules/safe-area-guide-ui.mjs';

const PORTRAIT = { width: 1080, height: 1920 };
const LANDSCAPE = { width: 1920, height: 1080 };
const SQUARE = { width: 1000, height: 1000 };

function approx(actual, expected, tolerance = 0.001) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`,
  );
}

function assertNoNaN(value) {
  const walk = (node) => {
    if (typeof node === 'number') assert.ok(Number.isFinite(node));
    else if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') Object.values(node).forEach(walk);
  };
  walk(value);
}

test('exports core model constants', () => {
  assert.equal(STATE_VERSION, 1);
  assert.deepEqual(OVERLAY_KINDS, [
    'actionSafe',
    'titleSafe',
    'subtitleSafe',
    'centerCrosshair',
    'thirdsGrid',
    'platformUi',
    'customMargin',
  ]);
  assert.deepEqual(SAFE_KINDS, ['actionSafe', 'titleSafe', 'subtitleSafe']);
  assert.deepEqual(DISPLAY_MODES, ['overlap', 'exclusive']);
  assert.deepEqual(Object.keys(COLOR_TOKENS), [
    'white',
    'black',
    'red',
    'amber',
    'cyan',
    'magenta',
  ]);
  assert.deepEqual(Object.keys(PLATFORM_PRESETS), ['shorts', 'reels', 'tiktok']);
});

test('describeAspect identifies portrait, landscape, square and labels', () => {
  assert.equal(describeAspect(PORTRAIT).aspectLabel, '9:16');
  assert.equal(describeAspect(PORTRAIT).orientation, 'portrait');
  assert.equal(describeAspect(LANDSCAPE).aspectLabel, '16:9');
  assert.equal(describeAspect(LANDSCAPE).orientation, 'landscape');
  assert.equal(describeAspect(SQUARE).aspectLabel, '1:1');
  assert.equal(describeAspect(SQUARE).orientation, 'square');
  assert.equal(describeAspect({ width: 1080, height: 1620 }).aspectLabel, '2:3');
});

test('normalizeCanvasSize falls back for invalid canvas values', () => {
  const fallback = normalizeCanvasSize({ width: 0, height: 100 });
  assert.equal(fallback.valid, false);
  assert.equal(fallback.width, 1920);
  assert.equal(fallback.height, 1080);
  assert.equal(fallback.warning, 'invalid-canvas-size');
  assert.equal(normalizeCanvasSize(null).valid, false);
});

test('preview frame exact fit for portrait, landscape and square', () => {
  const p = computePreviewFrame({ canvas: PORTRAIT, preview: { width: 540, height: 960 } });
  assert.equal(p.fitMode, 'exact');
  assert.equal(p.empty, false);
  assert.equal(p.x, 0);
  assert.equal(p.y, 0);
  assert.equal(p.width, 540);
  assert.equal(p.height, 960);
  assert.deepEqual(p.letterbox, { top: 0, bottom: 0 });
  assert.deepEqual(p.pillarbox, { left: 0, right: 0 });

  const l = computePreviewFrame({ canvas: LANDSCAPE, preview: { width: 960, height: 540 } });
  assert.equal(l.fitMode, 'exact');
  assert.equal(l.width, 960);
  assert.equal(l.height, 540);

  const s = computePreviewFrame({ canvas: SQUARE, preview: { width: 500, height: 500 } });
  assert.equal(s.fitMode, 'exact');
  assert.equal(s.width, 500);
  assert.equal(s.height, 500);
});

test('pillarbox offsets when preview is wider than portrait canvas', () => {
  const frame = computePreviewFrame({
    canvas: PORTRAIT,
    preview: { width: 1080, height: 1080 },
  });
  assert.equal(frame.fitMode, 'pillarbox');
  approx(frame.width, 607.5);
  approx(frame.height, 1080);
  approx(frame.x, 236.25);
  assert.equal(frame.y, 0);
  assert.deepEqual(frame.letterbox, { top: 0, bottom: 0 });
  approx(frame.pillarbox.left, 236.25);
  approx(frame.pillarbox.right, 236.25);
});

test('letterbox offsets when preview is taller than landscape canvas', () => {
  const frame = computePreviewFrame({
    canvas: LANDSCAPE,
    preview: { width: 1080, height: 1080 },
  });
  assert.equal(frame.fitMode, 'letterbox');
  approx(frame.width, 1080);
  approx(frame.height, 607.5);
  assert.equal(frame.x, 0);
  approx(frame.y, 236.25);
  approx(frame.letterbox.top, 236.25);
  approx(frame.letterbox.bottom, 236.25);
  assert.deepEqual(frame.pillarbox, { left: 0, right: 0 });
});

test('zero or negative preview size produces empty deterministic frame', () => {
  for (const preview of [
    { width: 0, height: 1080 },
    { width: 1080, height: 0 },
    { width: -10, height: 20 },
    { width: 0, height: 0 },
  ]) {
    const frame = computePreviewFrame({ canvas: PORTRAIT, preview });
    assert.equal(frame.empty, true);
    assert.equal(frame.fitMode, 'empty');
    assert.equal(frame.width, 0);
    assert.equal(frame.height, 0);
    assert.equal(frame.scale, 0);
    assert.equal(frame.x, 0);
    assert.equal(frame.y, 0);
    assert.ok(frame.warnings.includes('empty-preview'));
    assertNoNaN(frame);
  }
});

test('geometry with zero preview gives zeroed overlay rects and lines without NaN', () => {
  const geometry = computeOverlayGeometry({
    canvas: PORTRAIT,
    preview: { width: 0, height: 0 },
    state: createOverlayState({ mode: 'overlap', enabled: { thirdsGrid: true } }),
  });
  assertNoNaN(geometry);
  for (const kind of OVERLAY_KINDS) {
    for (const rect of geometry.overlays[kind].rects) {
      assert.equal(rect.x, 0);
      assert.equal(rect.y, 0);
      assert.equal(rect.width, 0);
      assert.equal(rect.height, 0);
    }
    for (const line of geometry.overlays[kind].lines) {
      assert.equal(line.x1, 0);
      assert.equal(line.y1, 0);
      assert.equal(line.x2, 0);
      assert.equal(line.y2, 0);
    }
  }
});

test('invalid canvas triggers fallback warning in geometry', () => {
  const geometry = computeOverlayGeometry({
    canvas: { width: 0, height: 0 },
    preview: { width: 1920, height: 1080 },
  });
  assert.ok(geometry.warnings.includes('invalid-canvas-size'));
  assert.equal(geometry.canvas.width, 1920);
  assert.equal(geometry.canvas.height, 1080);
});

test('actionSafe rect uses 5 percent inset in preview pixels', () => {
  const geometry = computeOverlayGeometry({
    canvas: PORTRAIT,
    preview: { width: 540, height: 960 },
    state: createOverlayState(),
  });
  const rect = geometry.overlays.actionSafe.rects[0];
  assert.equal(rect.id, 'actionSafe-area');
  assert.equal(rect.x, 27);
  assert.equal(rect.y, 48);
  assert.equal(rect.width, 486);
  assert.equal(rect.height, 864);
  assert.deepEqual(rect.normalized, { x: 0.05, y: 0.05, width: 0.9, height: 0.9 });
});

test('titleSafe rect uses 10 percent inset', () => {
  const geometry = computeOverlayGeometry({
    canvas: LANDSCAPE,
    preview: { width: 960, height: 540 },
    state: createOverlayState(),
  });
  const rect = geometry.overlays.titleSafe.rects[0];
  assert.equal(rect.x, 96);
  assert.equal(rect.y, 54);
  assert.equal(rect.width, 768);
  assert.equal(rect.height, 432);
});

test('subtitleSafe rect is the lower central safe band', () => {
  const geometry = computeOverlayGeometry({
    canvas: SQUARE,
    preview: { width: 500, height: 500 },
    state: createOverlayState(),
  });
  const rect = geometry.overlays.subtitleSafe.rects[0];
  assert.deepEqual(rect.normalized, { x: 0.1, y: 0.6, width: 0.8, height: 0.25 });
  assert.equal(rect.x, 50);
  assert.equal(rect.y, 300);
  assert.equal(rect.width, 400);
  assert.equal(rect.height, 125);
});

test('customMargin clamps margin 0..50 and derives rect deterministically', () => {
  const full = computeOverlayGeometry({
    canvas: PORTRAIT,
    preview: { width: 540, height: 960 },
    state: createOverlayState({ marginPercent: -20 }),
  });
  assert.deepEqual(full.overlays.customMargin.rects[0].normalized, {
    x: 0,
    y: 0,
    width: 1,
    height: 1,
  });

  const zero = computeOverlayGeometry({
    canvas: PORTRAIT,
    preview: { width: 540, height: 960 },
    state: createOverlayState({ marginPercent: 50 }),
  });
  assert.deepEqual(zero.overlays.customMargin.rects[0].normalized, {
    x: 0.5,
    y: 0.5,
    width: 0,
    height: 0,
  });
  assert.equal(zero.overlays.customMargin.rects[0].width, 0);
  assert.equal(zero.overlays.customMargin.rects[0].height, 0);

  const clampedHigh = computeOverlayGeometry({
    canvas: PORTRAIT,
    preview: { width: 540, height: 960 },
    state: createOverlayState({ marginPercent: 99 }),
  });
  assert.equal(clampedHigh.state.marginPercent, 50);
  assert.deepEqual(
    clampedHigh.overlays.customMargin.rects[0].normalized,
    zero.overlays.customMargin.rects[0].normalized,
  );
});

test('centerCrosshair produces full-width horizontal and full-height vertical lines', () => {
  const geometry = computeOverlayGeometry({
    canvas: PORTRAIT,
    preview: { width: 1080, height: 1080 },
    state: createOverlayState(),
  });
  const lines = geometry.overlays.centerCrosshair.lines;
  assert.equal(lines.length, 2);
  const horizontal = lines.find((l) => l.id === 'centerCrosshair-horizontal');
  const vertical = lines.find((l) => l.id === 'centerCrosshair-vertical');
  assert.equal(horizontal.x1, 236.25);
  assert.equal(horizontal.x2, 843.75);
  assert.equal(horizontal.y1, 540);
  assert.equal(horizontal.y2, 540);
  assert.equal(vertical.x1, 540);
  assert.equal(vertical.x2, 540);
  assert.equal(vertical.y1, 0);
  assert.equal(vertical.y2, 1080);
});

test('thirdsGrid produces two vertical and two horizontal lines at 1/3 and 2/3', () => {
  const geometry = computeOverlayGeometry({
    canvas: LANDSCAPE,
    preview: { width: 960, height: 540 },
    state: createOverlayState(),
  });
  const lines = geometry.overlays.thirdsGrid.lines;
  assert.equal(lines.length, 4);
  const v1 = lines.find((l) => l.id === 'thirdsGrid-vertical-1');
  const v2 = lines.find((l) => l.id === 'thirdsGrid-vertical-2');
  const h1 = lines.find((l) => l.id === 'thirdsGrid-horizontal-1');
  const h2 = lines.find((l) => l.id === 'thirdsGrid-horizontal-2');
  approx(v1.x1, 320);
  approx(v2.x1, 640);
  approx(h1.y1, 180);
  approx(h2.y1, 360);
  assert.equal(v1.y1, 0);
  assert.equal(v1.y2, 540);
  assert.equal(h1.x1, 0);
  assert.equal(h1.x2, 960);
});

test('platform UI presets render their three regions on 9:16', () => {
  for (const platform of ['shorts', 'reels', 'tiktok']) {
    const geometry = computeOverlayGeometry({
      canvas: PORTRAIT,
      preview: { width: 540, height: 960 },
      state: createOverlayState({ platform }),
    });
    const overlay = geometry.overlays.platformUi;
    assert.equal(overlay.rects.length, 3);
    assert.equal(overlay.meta.platform, platform);
    assert.equal(overlay.meta.supportedAspect, true);
    assert.equal(overlay.meta.aspectSupport, 'native');
    assert.equal(overlay.meta.warning, null);
    assert.deepEqual(
      overlay.rects.map((r) => r.id),
      ['platformUi-topBar', 'platformUi-rightRail', 'platformUi-bottomInfo'],
    );
    for (const rect of overlay.rects) {
      assert.ok(rect.width > 0);
      assert.ok(rect.height > 0);
      assert.ok(rect.x >= 0 && rect.x + rect.width <= 540.001);
      assert.ok(rect.y >= 0 && rect.y + rect.height <= 960.001);
    }
  }
  assert.notDeepEqual(
    PLATFORM_PRESETS.shorts.regions,
    PLATFORM_PRESETS.reels.regions,
  );
  assert.notDeepEqual(
    PLATFORM_PRESETS.reels.regions,
    PLATFORM_PRESETS.tiktok.regions,
  );
});

test('platform UI unsupported aspect falls back to normalized regions with flags', () => {
  const geometry = computeOverlayGeometry({
    canvas: LANDSCAPE,
    preview: { width: 960, height: 540 },
    state: createOverlayState({ platform: 'shorts' }),
  });
  const overlay = geometry.overlays.platformUi;
  assert.equal(overlay.meta.supportedAspect, false);
  assert.equal(overlay.meta.aspectSupport, 'fallback-normalized');
  assert.equal(overlay.meta.warning, 'platform-aspect-fallback');
  assert.equal(overlay.rects.length, 3);
  assert.ok(geometry.warnings.includes('platform-aspect-fallback'));
  assert.equal(overlay.rects[0].x, 0);
  assert.equal(overlay.rects[0].width, 960);
});

test('platform UI unsupported aspect can hide regions via policy', () => {
  const geometry = computeOverlayGeometry({
    canvas: SQUARE,
    preview: { width: 500, height: 500 },
    state: createOverlayState({ platform: 'reels' }),
    platformAspectPolicy: 'hide',
  });
  const overlay = geometry.overlays.platformUi;
  assert.equal(overlay.meta.supportedAspect, false);
  assert.equal(overlay.meta.aspectSupport, 'hidden');
  assert.equal(overlay.rects.length, 0);
  assert.equal(overlay.meta.warning, 'platform-aspect-fallback');
});

test('pixel coordinates include letterbox/pillarbox offsets', () => {
  const geometry = computeOverlayGeometry({
    canvas: PORTRAIT,
    preview: { width: 1080, height: 1080 },
    state: createOverlayState({ platform: 'shorts' }),
  });
  const frame = geometry.frame;
  const topBar = geometry.overlays.platformUi.rects[0];
  assert.equal(topBar.x, frame.x);
  assert.equal(topBar.y, frame.y);
  assert.equal(topBar.width, frame.width);
  approx(topBar.height, frame.height * 0.07);
});

test('overlap mode shows all enabled overlays and hides disabled ones', () => {
  const state = createOverlayState({
    mode: 'overlap',
    enabled: { actionSafe: true, titleSafe: true, thirdsGrid: true, platformUi: false },
  });
  assert.deepEqual(getVisibleKinds(state), ['actionSafe', 'titleSafe', 'thirdsGrid']);
  const geometry = computeOverlayGeometry({
    canvas: PORTRAIT,
    preview: { width: 540, height: 960 },
    state,
  });
  assert.equal(geometry.overlays.actionSafe.visible, true);
  assert.equal(geometry.overlays.titleSafe.visible, true);
  assert.equal(geometry.overlays.thirdsGrid.visible, true);
  assert.equal(geometry.overlays.platformUi.visible, false);
  assert.equal(geometry.overlays.centerCrosshair.visible, false);
});

test('exclusive mode shows only one active overlay', () => {
  let state = createOverlayState({ mode: 'exclusive' });
  assert.deepEqual(getVisibleKinds(state), ['actionSafe']);

  state = setActiveOverlay(state, 'thirdsGrid');
  assert.deepEqual(getVisibleKinds(state), ['thirdsGrid']);
  const geometry = computeOverlayGeometry({
    canvas: PORTRAIT,
    preview: { width: 540, height: 960 },
    state,
  });
  assert.equal(geometry.overlays.thirdsGrid.visible, true);
  assert.equal(geometry.overlays.actionSafe.visible, false);
  assert.equal(geometry.overlays.titleSafe.visible, false);
});

test('enabling a kind in exclusive mode makes it the sole active overlay', () => {
  let state = createOverlayState({ mode: 'exclusive', activeKind: 'actionSafe' });
  state = setOverlayEnabled(state, 'centerCrosshair', true);
  assert.equal(state.activeKind, 'centerCrosshair');
  assert.deepEqual(getVisibleKinds(state), ['centerCrosshair']);
});

test('disabling the active overlay in exclusive mode leaves none visible', () => {
  let state = createOverlayState({ mode: 'exclusive', activeKind: 'actionSafe' });
  state = setOverlayEnabled(state, 'actionSafe', false);
  assert.equal(state.activeKind, null);
  assert.deepEqual(getVisibleKinds(state), []);
});

test('switching display modes picks or clears activeKind deterministically', () => {
  let state = createOverlayState({
    enabled: { actionSafe: false, titleSafe: false, platformUi: true },
  });
  assert.deepEqual(getVisibleKinds(state), ['platformUi']);
  state = setDisplayMode(state, 'exclusive');
  assert.equal(state.mode, 'exclusive');
  assert.equal(state.activeKind, 'platformUi');
  assert.deepEqual(getVisibleKinds(state), ['platformUi']);

  state = setDisplayMode(state, 'overlap');
  assert.equal(state.mode, 'overlap');
  assert.equal(state.activeKind, null);
  assert.deepEqual(getVisibleKinds(state), ['platformUi']);

  state = setDisplayMode(state, 'exclusive');
  assert.equal(state.activeKind, 'platformUi');
});

test('setActiveOverlay enables the target and null clears it', () => {
  let state = createOverlayState();
  state = setActiveOverlay(state, 'customMargin');
  assert.equal(state.activeKind, 'customMargin');
  assert.equal(state.enabled.customMargin, true);
  state = setActiveOverlay(state, null);
  assert.equal(state.activeKind, null);
});

test('toggleOverlay flips enabled state in overlap mode', () => {
  let state = createOverlayState();
  state = toggleOverlay(state, 'thirdsGrid');
  assert.equal(state.enabled.thirdsGrid, true);
  state = toggleOverlay(state, 'thirdsGrid');
  assert.equal(state.enabled.thirdsGrid, false);
});

test('opacity is clamped to 0..1', () => {
  const base = createOverlayState();
  assert.equal(setOpacity(base, 2).opacity, 1);
  assert.equal(setOpacity(base, -0.5).opacity, 0);
  assert.equal(setOpacity(base, 0.42).opacity, 0.42);
  assert.equal(setOpacity(base, Number.NaN).opacity, base.opacity);
  assert.equal(createOverlayState({ opacity: 9 }).opacity, 1);
});

test('color token selection accepts known tokens and ignores invalid ones', () => {
  const base = createOverlayState();
  const cyan = setColorToken(base, 'cyan');
  assert.equal(cyan.colorToken, 'cyan');
  assert.deepEqual(setColorToken(base, 'not-a-color'), normalizeOverlayState(base));
  const geometry = computeOverlayGeometry({
    canvas: PORTRAIT,
    preview: { width: 540, height: 960 },
    state: cyan,
  });
  assert.equal(geometry.overlays.actionSafe.color, '#32d5ff');
  assert.equal(geometry.overlays.actionSafe.colorToken, 'cyan');
  assert.equal(geometry.overlays.actionSafe.opacity, cyan.opacity);
});

test('marginPercent state setter clamps to 0..50', () => {
  const base = createOverlayState();
  assert.equal(setMarginPercent(base, -5).marginPercent, 0);
  assert.equal(setMarginPercent(base, 75).marginPercent, 50);
  assert.equal(setMarginPercent(base, 12.5).marginPercent, 12.5);
  assert.equal(setMarginPercent(base, Number.NaN).marginPercent, base.marginPercent);
});

test('platform setter ignores unknown platform ids', () => {
  const base = createOverlayState();
  assert.equal(setPlatform(base, 'tiktok').platform, 'tiktok');
  assert.deepEqual(setPlatform(base, 'unknown'), normalizeOverlayState(base));
});

test('invalid kind setter calls are no-ops', () => {
  const base = createOverlayState();
  assert.deepEqual(setOverlayEnabled(base, 'nope', true), normalizeOverlayState(base));
  assert.deepEqual(toggleOverlay(base, 'nope'), normalizeOverlayState(base));
  assert.deepEqual(setActiveOverlay(base, 'nope'), normalizeOverlayState(base));
});

test('serializeState and restoreState round-trip all state fields', () => {
  const state = createOverlayState({
    mode: 'exclusive',
    activeKind: 'platformUi',
    opacity: 0.4,
    colorToken: 'amber',
    marginPercent: 18,
    platform: 'reels',
    enabled: { actionSafe: false, titleSafe: true, platformUi: true },
  });
  const serialized = serializeState(state);
  const parsed = JSON.parse(serialized);
  assert.equal(parsed.version, 1);
  assert.deepEqual(Object.keys(parsed), [
    'version',
    'mode',
    'activeKind',
    'opacity',
    'colorToken',
    'marginPercent',
    'platform',
    'enabled',
  ]);
  assert.deepEqual(Object.keys(parsed.enabled), [...OVERLAY_KINDS]);
  assert.deepEqual(restoreState(serialized), state);
  assert.equal(serializeState(restoreState(serialized)), serialized);
});

test('restoreState handles bad JSON and partial payloads', () => {
  assert.deepEqual(restoreState('{not json'), createOverlayState());
  assert.deepEqual(restoreState(undefined), createOverlayState());

  const restored = restoreState({
    mode: 'exclusive',
    opacity: 5,
    marginPercent: 90,
    colorToken: 'bad',
    platform: 'bad',
    activeKind: 'bad',
    enabled: { actionSafe: false, unknown: true },
    extra: 'dropped',
  });
  assert.equal(restored.version, 1);
  assert.equal(restored.mode, 'exclusive');
  assert.equal(restored.opacity, 1);
  assert.equal(restored.marginPercent, 50);
  assert.equal(restored.colorToken, 'white');
  assert.equal(restored.platform, 'shorts');
  assert.equal(restored.activeKind, null);
  assert.equal(restored.enabled.actionSafe, false);
  assert.equal(restored.enabled.titleSafe, true);
  assert.equal(Object.hasOwn(restored, 'extra'), false);
});

test('applyOverlayRecipe applies show/hide/mode/active and visual options', () => {
  const base = createOverlayState();
  const next = applyOverlayRecipe(base, {
    show: ['thirdsGrid', 'platformUi'],
    hide: ['actionSafe', 'titleSafe'],
    mode: 'exclusive',
    active: 'platformUi',
    opacity: 2,
    color: 'cyan',
    marginPercent: 99,
    platform: 'tiktok',
  });
  assert.equal(next.mode, 'exclusive');
  assert.equal(next.activeKind, 'platformUi');
  assert.equal(next.enabled.thirdsGrid, true);
  assert.equal(next.enabled.platformUi, true);
  assert.equal(next.enabled.actionSafe, false);
  assert.equal(next.enabled.titleSafe, false);
  assert.equal(next.opacity, 1);
  assert.equal(next.colorToken, 'cyan');
  assert.equal(next.marginPercent, 50);
  assert.equal(next.platform, 'tiktok');
  assert.deepEqual(getVisibleKinds(next), ['platformUi']);
});

test('applyOverlayRecipe supports reset, toggle, enabled map and margin alias', () => {
  let state = createOverlayState({ opacity: 0.2, platform: 'reels' });
  state = applyOverlayRecipe(state, { reset: true });
  assert.deepEqual(state, normalizeOverlayState(createOverlayState()));

  state = applyOverlayRecipe(state, {
    enabled: { centerCrosshair: true },
    toggle: ['thirdsGrid'],
    margin: 12,
    colorToken: 'red',
  });
  assert.equal(state.enabled.centerCrosshair, true);
  assert.equal(state.enabled.thirdsGrid, true);
  assert.equal(state.marginPercent, 12);
  assert.equal(state.colorToken, 'red');
});

test('describeOverlayCatalog exposes deterministic AI/API metadata', () => {
  const catalog = describeOverlayCatalog();
  assert.equal(catalog.version, 1);
  assert.deepEqual(catalog.kinds.map((k) => k.kind), [...OVERLAY_KINDS]);
  assert.deepEqual(
    catalog.kinds.filter((k) => k.safe).map((k) => k.kind),
    [...SAFE_KINDS],
  );
  assert.deepEqual(catalog.displayModes, [...DISPLAY_MODES]);
  assert.equal(catalog.colorTokens.cyan, '#32d5ff');
  assert.deepEqual(catalog.marginPercentRange, [0, 50]);
  assert.deepEqual(
    catalog.platforms.map((p) => p.id),
    ['shorts', 'reels', 'tiktok'],
  );
  assert.ok(catalog.recipeFields.includes('marginPercent'));
  assert.ok(catalog.unsupportedPlatformAspectRule.includes('9:16'));
});

test('computeOverlayGeometry is deterministic across repeated calls', () => {
  const options = {
    canvas: PORTRAIT,
    preview: { width: 720, height: 720 },
    state: createOverlayState({
      mode: 'overlap',
      enabled: {
        actionSafe: true,
        titleSafe: true,
        subtitleSafe: true,
        centerCrosshair: true,
        thirdsGrid: true,
        platformUi: true,
        customMargin: true,
      },
      marginPercent: 7,
      opacity: 0.55,
      colorToken: 'magenta',
    }),
  };
  const first = computeOverlayGeometry(options);
  const second = computeOverlayGeometry(options);
  assert.deepEqual(first, second);
  assertNoNaN(first);
});

test('all overlay kinds compute geometry for portrait, landscape and square', () => {
  const state = createOverlayState({
    enabled: Object.fromEntries(OVERLAY_KINDS.map((k) => [k, true])),
    marginPercent: 8,
  });
  for (const canvas of [PORTRAIT, LANDSCAPE, SQUARE]) {
    const geometry = computeOverlayGeometry({
      canvas,
      preview: { width: 400, height: 400 },
      state,
    });
    for (const kind of OVERLAY_KINDS) {
      const overlay = geometry.overlays[kind];
      assert.equal(overlay.visible, true);
      assert.ok(overlay.rects.length + overlay.lines.length > 0);
    }
    assert.equal(geometry.overlays.actionSafe.rects.length, 1);
    assert.equal(geometry.overlays.centerCrosshair.lines.length, 2);
    assert.equal(geometry.overlays.thirdsGrid.lines.length, 4);
    assert.equal(geometry.overlays.platformUi.rects.length, 3);
    assertNoNaN(geometry);
  }
});

test('detectOcclusions computes platform overlap ratio and safe-outside ratio', () => {
  const results = detectOcclusions({
    state: createOverlayState({ platform: 'shorts' }),
    canvas: PORTRAIT,
    elements: [{ id: 'title', x: 0, y: 0, width: 1, height: 0.1 }],
    safeKinds: ['actionSafe'],
  });
  assert.equal(results.length, 1);
  const result = results[0];
  assert.equal(result.elementId, 'title');
  assert.equal(result.overlapsPlatformUi, true);
  assert.equal(result.outsideSafe, true);
  assert.equal(result.collisions.length, 2);
  assert.equal(result.collisions[0].type, 'platform-ui');
  assert.equal(result.collisions[0].zoneId, 'topBar');
  assert.equal(result.collisions[0].overlapRatio, 0.7);
  assert.equal(result.collisions[0].overlapArea, 0.07);
  assert.deepEqual(result.collisions[0].overlapRect, {
    x: 0,
    y: 0,
    width: 1,
    height: 0.07,
  });
  assert.equal(result.collisions[1].type, 'safe-outside');
  assert.equal(result.collisions[1].zoneId, 'actionSafe-outside');
  assert.equal(result.collisions[1].overlapRatio, 0.55);
  assert.equal(result.collisions[1].overlapArea, 0.055);
  assert.equal(result.maxOverlapRatio, 0.7);
});

test('detectOcclusions returns no collisions for element fully inside safe area', () => {
  const results = detectOcclusions({
    state: createOverlayState(),
    canvas: PORTRAIT,
    elements: [{ id: 'safe', x: 0.2, y: 0.2, width: 0.2, height: 0.2 }],
    safeKinds: ['actionSafe', 'titleSafe'],
  });
  assert.equal(results[0].collisions.length, 0);
  assert.equal(results[0].overlapsPlatformUi, false);
  assert.equal(results[0].outsideSafe, false);
  assert.equal(results[0].maxOverlapRatio, 0);
});

test('detectOcclusions reports exact outside ratio when crossing safe boundary', () => {
  const results = detectOcclusions({
    state: createOverlayState(),
    canvas: PORTRAIT,
    elements: [{ id: 'edge', x: 0, y: 0, width: 0.1, height: 0.1 }],
    safeKinds: ['actionSafe'],
    includePlatformUi: false,
  });
  const result = results[0];
  assert.equal(result.collisions.length, 1);
  assert.equal(result.collisions[0].overlapRatio, 0.75);
  assert.equal(result.collisions[0].overlapArea, 0.0075);
  assert.deepEqual(result.collisions[0].overlapRects, [
    { x: 0, y: 0, width: 0.1, height: 0.05 },
    { x: 0, y: 0.05, width: 0.05, height: 0.05 },
  ]);
});

test('detectOcclusions returns deterministic element and collision ordering', () => {
  const elements = [
    { id: 'b', x: 0, y: 0, width: 1, height: 1 },
    { id: 'a', x: 0, y: 0, width: 0.5, height: 0.5 },
  ];
  const results = detectOcclusions({
    state: createOverlayState({ platform: 'shorts' }),
    canvas: PORTRAIT,
    elements,
    safeKinds: ['titleSafe', 'actionSafe'],
  });
  assert.deepEqual(results.map((r) => r.elementId), ['b', 'a']);
  assert.deepEqual(
    results[0].collisions.map((c) => `${c.type}:${c.zoneId}`),
    [
      'platform-ui:bottomInfo',
      'platform-ui:rightRail',
      'platform-ui:topBar',
      'safe-outside:actionSafe-outside',
      'safe-outside:titleSafe-outside',
    ],
  );
  const again = detectOcclusions({
    state: createOverlayState({ platform: 'shorts' }),
    canvas: PORTRAIT,
    elements,
    safeKinds: ['titleSafe', 'actionSafe'],
  });
  assert.deepEqual(results, again);
});

test('detectOcclusions supports canvas-space element rectangles', () => {
  const normalized = detectOcclusions({
    state: createOverlayState({ platform: 'shorts' }),
    canvas: PORTRAIT,
    elements: [{ id: 'el', x: 0, y: 0, width: 1, height: 0.1 }],
    safeKinds: ['actionSafe'],
  });
  const canvasSpace = detectOcclusions({
    state: createOverlayState({ platform: 'shorts' }),
    canvas: PORTRAIT,
    elements: [
      { id: 'el', space: 'canvas', x: 0, y: 0, width: 1080, height: 192 },
    ],
    safeKinds: ['actionSafe'],
  });
  assert.deepEqual(canvasSpace, normalized);
  assert.equal(canvasSpace[0].collisions[0].overlapRatio, 0.7);
});

test('detectOcclusions handles zero-area, negative-size and out-of-frame elements', () => {
  const zero = detectOcclusions({
    state: createOverlayState(),
    canvas: PORTRAIT,
    elements: [{ id: 'zero', x: 0.5, y: 0.5, width: 0, height: 0 }],
  });
  assert.equal(zero[0].area, 0);
  assert.equal(zero[0].collisions.length, 0);
  assert.equal(zero[0].maxOverlapRatio, 0);

  const negative = detectOcclusions({
    state: createOverlayState(),
    canvas: PORTRAIT,
    elements: [{ id: 'neg', x: 0.1, y: 0.1, width: -0.05, height: -0.05 }],
    includePlatformUi: false,
  });
  assert.deepEqual(negative[0].rect, {
    x: 0.05,
    y: 0.05,
    width: 0.05,
    height: 0.05,
  });

  const clipped = detectOcclusions({
    state: createOverlayState({ platform: 'shorts' }),
    canvas: PORTRAIT,
    elements: [{ id: 'out', x: -0.5, y: 0, width: 1, height: 0.1 }],
    includeSafe: false,
  });
  assert.deepEqual(clipped[0].rect, { x: 0, y: 0, width: 0.5, height: 0.1 });
  assert.equal(clipped[0].collisions[0].overlapRatio, 0.7);
});

test('detectOcclusions supports platformAspectPolicy hide and custom safeKinds', () => {
  const hidden = detectOcclusions({
    state: createOverlayState({ platform: 'reels' }),
    canvas: LANDSCAPE,
    elements: [{ id: 'full', x: 0, y: 0, width: 1, height: 1 }],
    platformAspectPolicy: 'hide',
    includeSafe: false,
  });
  assert.equal(hidden[0].collisions.length, 0);

  const subtitle = detectOcclusions({
    state: createOverlayState(),
    canvas: PORTRAIT,
    elements: [{ id: 'bottom', x: 0.1, y: 0.8, width: 0.8, height: 0.2 }],
    includePlatformUi: false,
    safeKinds: ['subtitleSafe'],
  });
  assert.equal(subtitle[0].collisions.length, 1);
  assert.equal(subtitle[0].collisions[0].safeKind, 'subtitleSafe');
  assert.equal(subtitle[0].collisions[0].overlapRatio, 0.75);
});
