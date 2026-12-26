// @ts-nocheck
// MontaCut preview safe-area / guide overlay pure module.
// No DOM, no I/O, no platform APIs. All geometry is computed in canvas
// coordinates first, then optionally mapped to viewport coordinates through a
// preview-only transform (contain fit + zoom / pan).
// Preview guides never affect render output.

export const SAFE_AREA_GUIDE_VERSION = 1;
export const SAFE_AREA_GUIDE_FORMAT = 'monta-preview-safe-area-guide@1';
export const SAFE_AREA_GUIDE_SCOPE = 'preview-only';

export const SAFE_AREA_LAYERS = Object.freeze(['actionSafe', 'subtitleSafe', 'titleSafe']);
export const GUIDE_LAYERS = Object.freeze(['center', 'thirds']);
export const OVERLAY_LAYERS = Object.freeze([...SAFE_AREA_LAYERS, ...GUIDE_LAYERS]);

export const DEFAULT_SAFE_RATIOS = Object.freeze({
  actionSafe: 0.93,
  subtitleSafe: 0.9,
  titleSafe: 0.9,
});

export const DEFAULT_VISIBLE = Object.freeze({
  actionSafe: true,
  subtitleSafe: true,
  titleSafe: false,
  center: false,
  thirds: false,
});

export const SAFE_AREA_GUIDE_DEFAULT_OPACITY = 0.75;
export const DEFAULT_LINE_WIDTH = 1;
export const MAX_LINE_WIDTH = 8;

export const CANVAS_PRESETS = Object.freeze({
  '16:9': Object.freeze({ width: 1920, height: 1080 }),
  '9:16': Object.freeze({ width: 1080, height: 1920 }),
  '1:1': Object.freeze({ width: 1080, height: 1080 }),
  '4:3': Object.freeze({ width: 1440, height: 1080 }),
  '3:4': Object.freeze({ width: 1080, height: 1440 }),
  '4:5': Object.freeze({ width: 1080, height: 1350 }),
  '5:4': Object.freeze({ width: 1350, height: 1080 }),
  '21:9': Object.freeze({ width: 2520, height: 1080 }),
});

// Icon tokens are host-agnostic names; the UI layer maps them to its icon set.
export const LAYER_META = Object.freeze({
  actionSafe: Object.freeze({
    id: 'actionSafe',
    kind: 'safe',
    icon: 'safe-action',
    label: '액션 안전영역',
    shortLabel: '액션 93%',
  }),
  subtitleSafe: Object.freeze({
    id: 'subtitleSafe',
    kind: 'safe',
    icon: 'safe-subtitle',
    label: '자막 안전영역',
    shortLabel: '자막 90%',
  }),
  titleSafe: Object.freeze({
    id: 'titleSafe',
    kind: 'safe',
    icon: 'safe-title',
    label: '타이틀 안전영역',
    shortLabel: '타이틀 90%',
  }),
  center: Object.freeze({
    id: 'center',
    kind: 'guide',
    icon: 'guide-center',
    label: '중앙 가이드',
    shortLabel: '중앙',
  }),
  thirds: Object.freeze({
    id: 'thirds',
    kind: 'guide',
    icon: 'guide-thirds',
    label: '삼분할 가이드',
    shortLabel: '삼분할',
  }),
});

export const GUIDE_BLOCK_REASONS = Object.freeze({
  INVALID_STATE: 'INVALID_STATE',
  INVALID_COMMAND: 'INVALID_COMMAND',
  UNKNOWN_COMMAND: 'UNKNOWN_COMMAND',
  INVALID_LAYER: 'INVALID_LAYER',
  INVALID_INPUT: 'INVALID_INPUT',
  INVALID_RECIPE: 'INVALID_RECIPE',
});

const EPSILON = 1e-9;

const isPlainObject = (value) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype ||
    Object.getPrototypeOf(value) === null);

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

function assertPlainObject(value, label) {
  if (!isPlainObject(value)) {
    throw new TypeError(`${label}: plain object required`);
  }
  return value;
}

function assertAllowedKeys(object, allowed, label) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      throw new TypeError(`${label}: unknown key "${key}"`);
    }
  }
  return object;
}

function assertFiniteNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${label}: finite number required`);
  }
  return value;
}

function assertPositiveNumber(value, label) {
  assertFiniteNumber(value, label);
  if (value <= 0) throw new RangeError(`${label}: must be > 0`);
  return value;
}

function assertBoolean(value, label) {
  if (typeof value !== 'boolean') throw new TypeError(`${label}: boolean required`);
  return value;
}

function isSafeLayer(layer) {
  return SAFE_AREA_LAYERS.includes(layer);
}

function isGuideLayer(layer) {
  return GUIDE_LAYERS.includes(layer);
}

function isOverlayLayer(layer) {
  return OVERLAY_LAYERS.includes(layer);
}

function assertLayer(layer, label = 'layer') {
  if (typeof layer !== 'string' || !isOverlayLayer(layer)) {
    throw new RangeError(`${label}: unknown overlay layer "${String(layer)}"`);
  }
  return layer;
}

function assertSafeRatio(ratio, label) {
  assertFiniteNumber(ratio, label);
  if (ratio <= 0 || ratio > 1) {
    throw new RangeError(`${label}: must be > 0 and <= 1`);
  }
  return ratio;
}

function parseRatioString(input) {
  const match = /^\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)\s*$/.exec(input);
  if (!match) throw new RangeError(`canvas: invalid aspect ratio string "${input}"`);
  const rw = Number(match[1]);
  const rh = Number(match[2]);
  if (!(rw > 0) || !(rh > 0)) throw new RangeError('canvas: aspect ratio must be positive');
  return { width: rw, height: rh };
}

function scaleRatioToPixels({ width, height }) {
  const longEdge = 1920;
  if (width >= height) {
    const h = Math.round((longEdge * height) / width);
    return { width: longEdge, height: Math.max(1, h) };
  }
  const w = Math.round((longEdge * width) / height);
  return { width: Math.max(1, w), height: longEdge };
}

/** Resolve a canvas spec into frozen pixel dimensions. */
export function resolveCanvasSize(input) {
  if (typeof input === 'string') {
    if (hasOwn(CANVAS_PRESETS, input)) {
      const preset = CANVAS_PRESETS[input];
      return deepFreeze({ width: preset.width, height: preset.height });
    }
    const ratio = parseRatioString(input);
    return deepFreeze(scaleRatioToPixels(ratio));
  }
  assertPlainObject(input, 'canvas');
  if (hasOwn(input, 'width') || hasOwn(input, 'height')) {
    assertAllowedKeys(input, ['width', 'height'], 'canvas');
    const width = assertPositiveNumber(input.width, 'canvas.width');
    const height = assertPositiveNumber(input.height, 'canvas.height');
    return deepFreeze({ width, height });
  }
  if (hasOwn(input, 'aspectRatio')) {
    assertAllowedKeys(input, ['aspectRatio', 'longEdge'], 'canvas');
    const ratioInput = input.aspectRatio;
    let ratio;
    let presetSize = null;
    if (typeof ratioInput === 'string') {
      if (hasOwn(CANVAS_PRESETS, ratioInput)) {
        presetSize = CANVAS_PRESETS[ratioInput];
        ratio = { width: presetSize.width, height: presetSize.height };
      } else {
        ratio = parseRatioString(ratioInput);
      }
    } else {
      assertPlainObject(ratioInput, 'canvas.aspectRatio');
      assertAllowedKeys(ratioInput, ['width', 'height'], 'canvas.aspectRatio');
      ratio = {
        width: assertPositiveNumber(ratioInput.width, 'canvas.aspectRatio.width'),
        height: assertPositiveNumber(ratioInput.height, 'canvas.aspectRatio.height'),
      };
    }
    if (hasOwn(input, 'longEdge')) {
      const longEdge = assertPositiveNumber(input.longEdge, 'canvas.longEdge');
      if (ratio.width >= ratio.height) {
        return deepFreeze({
          width: longEdge,
          height: Math.max(1, Math.round((longEdge * ratio.height) / ratio.width)),
        });
      }
      return deepFreeze({
        width: Math.max(1, Math.round((longEdge * ratio.width) / ratio.height)),
        height: longEdge,
      });
    }
    if (presetSize) {
      return deepFreeze({ width: presetSize.width, height: presetSize.height });
    }
    return deepFreeze(scaleRatioToPixels(ratio));
  }
  throw new TypeError('canvas: expected { width, height }, { aspectRatio } or preset name');
}

/** Describe canvas dimensions and orientation. */
export function describeCanvasSize(canvas) {
  const size = resolveCanvasSize(canvas);
  const aspectRatio = size.width / size.height;
  let orientation = 'square';
  if (aspectRatio < 1 - EPSILON) orientation = 'portrait';
  else if (aspectRatio > 1 + EPSILON) orientation = 'landscape';
  return deepFreeze({
    width: size.width,
    height: size.height,
    aspectRatio,
    orientation,
  });
}

/** Normalize safe-area ratios (fraction of canvas width/height). */
export function normalizeSafeAreaRatios(input = {}) {
  if (input === undefined || input === null) input = {};
  assertPlainObject(input, 'safeRatios');
  assertAllowedKeys(input, SAFE_AREA_LAYERS, 'safeRatios');
  const ratios = { ...DEFAULT_SAFE_RATIOS };
  for (const layer of SAFE_AREA_LAYERS) {
    if (hasOwn(input, layer)) {
      ratios[layer] = assertSafeRatio(input[layer], `safeRatios.${layer}`);
    }
  }
  return deepFreeze(ratios);
}

/** Normalize per-layer visibility flags. */
export function normalizeSafeAreaGuideVisibility(input = {}) {
  if (input === undefined || input === null) input = {};
  assertPlainObject(input, 'visible');
  assertAllowedKeys(input, OVERLAY_LAYERS, 'visible');
  const visible = { ...DEFAULT_VISIBLE };
  for (const layer of OVERLAY_LAYERS) {
    if (hasOwn(input, layer)) {
      visible[layer] = assertBoolean(input[layer], `visible.${layer}`);
    }
  }
  return deepFreeze(visible);
}

const STATE_KEYS = [
  'version',
  'canvas',
  'safeRatios',
  'visible',
  'opacity',
  'lineWidth',
  'exportExclude',
  'affectsRenderOutput',
];

/** Normalize a preview safe-area/guide state into a frozen canonical object. */
export function normalizeSafeAreaGuideState(input = {}) {
  if (input === undefined || input === null) input = {};
  assertPlainObject(input, 'state');
  assertAllowedKeys(input, STATE_KEYS, 'state');

  if (hasOwn(input, 'version') && input.version !== SAFE_AREA_GUIDE_VERSION) {
    throw new RangeError(`state.version: unsupported version ${String(input.version)}`);
  }
  if (hasOwn(input, 'exportExclude') && input.exportExclude !== true) {
    throw new RangeError('state.exportExclude: must be true');
  }
  if (hasOwn(input, 'affectsRenderOutput') && input.affectsRenderOutput !== false) {
    throw new RangeError('state.affectsRenderOutput: must be false');
  }

  const canvas = hasOwn(input, 'canvas') ? resolveCanvasSize(input.canvas) : resolveCanvasSize('16:9');
  const safeRatios = normalizeSafeAreaRatios(input.safeRatios);
  const visible = normalizeSafeAreaGuideVisibility(input.visible);

  const opacity = hasOwn(input, 'opacity') ? input.opacity : SAFE_AREA_GUIDE_DEFAULT_OPACITY;
  assertFiniteNumber(opacity, 'state.opacity');
  if (opacity < 0 || opacity > 1) {
    throw new RangeError('state.opacity: must be between 0 and 1');
  }

  const lineWidth = hasOwn(input, 'lineWidth') ? input.lineWidth : DEFAULT_LINE_WIDTH;
  assertFiniteNumber(lineWidth, 'state.lineWidth');
  if (lineWidth <= 0 || lineWidth > MAX_LINE_WIDTH) {
    throw new RangeError(`state.lineWidth: must be > 0 and <= ${MAX_LINE_WIDTH}`);
  }

  return deepFreeze({
    version: SAFE_AREA_GUIDE_VERSION,
    canvas: { width: canvas.width, height: canvas.height },
    safeRatios,
    visible,
    opacity,
    lineWidth,
    exportExclude: true,
    affectsRenderOutput: false,
  });
}

/** Default visibility flags for the action/subtitle/title safe, center and thirds layers. */
export function getDefaultSafeAreaGuideVisibility() {
  return deepFreeze({ ...DEFAULT_VISIBLE });
}

/** Derived overlay flags: which layers are currently visible (frozen copy). */
export function getSafeAreaGuideVisibilityFlags(state) {
  const current = normalizeSafeAreaGuideState(state);
  const flags = {};
  for (const layer of OVERLAY_LAYERS) flags[layer] = current.visible[layer];
  return deepFreeze(flags);
}

/** Create a preview safe-area/guide state from partial options. */
export function createSafeAreaGuideState(options = {}) {
  return normalizeSafeAreaGuideState(options);
}

/** Toggle one overlay layer and return a new frozen state. */
export function toggleSafeAreaGuideLayer(state, layer) {
  const current = normalizeSafeAreaGuideState(state);
  assertLayer(layer);
  return normalizeSafeAreaGuideState({
    ...current,
    visible: { ...current.visible, [layer]: !current.visible[layer] },
  });
}

/** Set one overlay layer's visibility and return a new frozen state. */
export function setSafeAreaGuideLayerVisible(state, layer, visible) {
  const current = normalizeSafeAreaGuideState(state);
  assertLayer(layer);
  assertBoolean(visible, 'visible');
  return normalizeSafeAreaGuideState({
    ...current,
    visible: { ...current.visible, [layer]: visible },
  });
}

/**
 * Set visibility for several overlay layers in one step.
 * Layers not listed keep their current flag. Unknown layers or non-boolean
 * flags reject the whole change (no partial application).
 */
export function setSafeAreaGuideLayersVisible(state, patch) {
  const current = normalizeSafeAreaGuideState(state);
  assertPlainObject(patch, 'visible');
  assertAllowedKeys(patch, OVERLAY_LAYERS, 'visible');
  const nextVisible = { ...current.visible };
  for (const layer of OVERLAY_LAYERS) {
    if (hasOwn(patch, layer)) {
      nextVisible[layer] = assertBoolean(patch[layer], `visible.${layer}`);
    }
  }
  return normalizeSafeAreaGuideState({ ...current, visible: nextVisible });
}

/**
 * Toggle several overlay layers at once (independently, in the given order).
 * A layer listed twice toggles twice, matching two separate toggles.
 */
export function toggleSafeAreaGuideLayers(state, layers) {
  const current = normalizeSafeAreaGuideState(state);
  validateLayerList(layers);
  let next = current;
  for (const layer of layers) next = toggleSafeAreaGuideLayer(next, layer);
  return next;
}

/**
 * Apply a visibility request that either lists layers to toggle (array) or
 * maps each layer to an explicit boolean (object).
 */
export function applySafeAreaGuideToggles(state, toggles) {
  if (Array.isArray(toggles)) return toggleSafeAreaGuideLayers(state, toggles);
  return setSafeAreaGuideLayersVisible(state, toggles);
}

/** Set the canvas size/aspect and return a new frozen state. */
export function setSafeAreaGuideCanvas(state, canvas) {
  const current = normalizeSafeAreaGuideState(state);
  return normalizeSafeAreaGuideState({ ...current, canvas: resolveCanvasSize(canvas) });
}

/** Override one safe-area ratio parameter (0 < ratio <= 1). */
export function setSafeAreaGuideRatio(state, layer, ratio) {
  const current = normalizeSafeAreaGuideState(state);
  if (!isSafeLayer(layer)) {
    throw new RangeError(`layer: "${String(layer)}" is not a safe-area layer`);
  }
  assertSafeRatio(ratio, `safeRatios.${layer}`);
  return normalizeSafeAreaGuideState({
    ...current,
    safeRatios: { ...current.safeRatios, [layer]: ratio },
  });
}

export function setSafeAreaGuideOpacity(state, opacity) {
  const current = normalizeSafeAreaGuideState(state);
  return normalizeSafeAreaGuideState({ ...current, opacity });
}

export function setSafeAreaGuideLineWidth(state, lineWidth) {
  const current = normalizeSafeAreaGuideState(state);
  return normalizeSafeAreaGuideState({ ...current, lineWidth });
}

/** Reset visibility, ratios, opacity and line width, keeping the canvas. */
export function resetSafeAreaGuideState(state) {
  const current = normalizeSafeAreaGuideState(state);
  return createSafeAreaGuideState({ canvas: current.canvas });
}

/** Visible overlay layers in canonical order. */
export function getVisibleSafeAreaGuideLayers(state) {
  const current = normalizeSafeAreaGuideState(state);
  return deepFreeze(OVERLAY_LAYERS.filter((layer) => current.visible[layer]));
}

/** Stable key for the current visibility combination (e.g. "actionSafe+center"). */
export function getSafeAreaGuideCombinationKey(state) {
  const layers = getVisibleSafeAreaGuideLayers(state);
  return layers.length === 0 ? 'none' : layers.join('+');
}

/** Small icon-button model for the preview toolbar. */
export function getSafeAreaGuideToggleButtons(state) {
  const current = normalizeSafeAreaGuideState(state);
  return deepFreeze(
    OVERLAY_LAYERS.map((layer) => {
      const meta = LAYER_META[layer];
      const active = current.visible[layer];
      const isTitleSafe15 = layer === 'titleSafe' && Math.abs(current.safeRatios.titleSafe - 0.7) < 0.0001;
      return {
        id: layer,
        layer,
        group: meta.kind,
        icon: meta.icon,
        label: isTitleSafe15 ? '세이프존 15% · 각 변 15% 인셋' : meta.label,
        shortLabel: isTitleSafe15 ? '세이프존 15%' : meta.shortLabel,
        active,
        ariaPressed: active,
      };
    }),
  );
}

/** Summary of the current visible combination. */
export function getSafeAreaGuideSummary(state) {
  const current = normalizeSafeAreaGuideState(state);
  const visibleLayers = getVisibleSafeAreaGuideLayers(current);
  return deepFreeze({
    visibleLayers,
    activeCount: visibleLayers.length,
    combinationKey: getSafeAreaGuideCombinationKey(current),
  });
}

// ---------------------------------------------------------------------------
// Canvas-space geometry
// ---------------------------------------------------------------------------

function centeredSafeRect(canvas, ratio, id) {
  const width = canvas.width * ratio;
  const height = canvas.height * ratio;
  const x = (canvas.width - width) / 2;
  const y = (canvas.height - height) / 2;
  const normalized = {
    x: (1 - ratio) / 2,
    y: (1 - ratio) / 2,
    width: ratio,
    height: ratio,
  };
  return {
    id,
    kind: 'safe',
    ratio,
    x,
    y,
    width,
    height,
    right: x + width,
    bottom: y + height,
    normalized,
  };
}

/** Compute safe-area rectangles in canvas pixels for every safe layer. */
export function computeSafeAreaRects({ canvas, ratios } = {}) {
  const resolved = resolveCanvasSize(canvas);
  const normalizedRatios = normalizeSafeAreaRatios(ratios);
  const rects = {};
  for (const layer of SAFE_AREA_LAYERS) {
    rects[layer] = centeredSafeRect(resolved, normalizedRatios[layer], `${layer}-area`);
  }
  return deepFreeze({
    canvas: describeCanvasSize(resolved),
    ratios: normalizedRatios,
    rects,
  });
}

/** Compute guide lines (center or thirds) in canvas pixels. */
export function computeGuideLines({ canvas, kind } = {}) {
  if (!isGuideLayer(kind)) {
    throw new RangeError(`kind: unknown guide kind "${String(kind)}"`);
  }
  const resolved = resolveCanvasSize(canvas);
  const { width, height } = resolved;
  const lines = [];
  if (kind === 'center') {
    lines.push(
      { id: 'center-horizontal', kind, orientation: 'horizontal', x1: 0, y1: height / 2, x2: width, y2: height / 2 },
      { id: 'center-vertical', kind, orientation: 'vertical', x1: width / 2, y1: 0, x2: width / 2, y2: height },
    );
  } else {
    lines.push(
      { id: 'thirds-vertical-1', kind, orientation: 'vertical', x1: width / 3, y1: 0, x2: width / 3, y2: height },
      { id: 'thirds-vertical-2', kind, orientation: 'vertical', x1: (width * 2) / 3, y1: 0, x2: (width * 2) / 3, y2: height },
      { id: 'thirds-horizontal-1', kind, orientation: 'horizontal', x1: 0, y1: height / 3, x2: width, y2: height / 3 },
      { id: 'thirds-horizontal-2', kind, orientation: 'horizontal', x1: 0, y1: (height * 2) / 3, x2: width, y2: (height * 2) / 3 },
    );
  }
  return deepFreeze(lines.map((line) => ({ ...line })));
}

/** Compute all overlay geometry in canvas coordinates. */
export function computeCanvasGuideGeometry(state) {
  const current = normalizeSafeAreaGuideState(state);
  const canvas = describeCanvasSize(current.canvas);
  const safe = computeSafeAreaRects({ canvas: current.canvas, ratios: current.safeRatios });
  const layers = {};

  for (const layer of SAFE_AREA_LAYERS) {
    layers[layer] = {
      id: layer,
      kind: 'safe',
      visible: current.visible[layer],
      rect: safe.rects[layer],
    };
  }
  for (const layer of GUIDE_LAYERS) {
    layers[layer] = {
      id: layer,
      kind: 'guide',
      visible: current.visible[layer],
      lines: computeGuideLines({ canvas: current.canvas, kind: layer }),
    };
  }

  const visibleLayers = OVERLAY_LAYERS.filter((layer) => current.visible[layer]);
  const visibleRects = [];
  const visibleLines = [];
  for (const layer of visibleLayers) {
    if (isSafeLayer(layer)) visibleRects.push(layers[layer].rect);
    else visibleLines.push(...layers[layer].lines);
  }

  return deepFreeze({
    space: 'canvas',
    canvas,
    ratios: safe.ratios,
    layers,
    visibleLayers,
    visibleRects,
    visibleLines,
  });
}

// ---------------------------------------------------------------------------
// Viewport transform (contain fit + zoom / pan)
// ---------------------------------------------------------------------------

/** Validate an affine preview transform: screen = canvas * scale + offset. */
export function normalizeViewTransform(transform) {
  assertPlainObject(transform, 'transform');
  assertAllowedKeys(transform, ['scale', 'offsetX', 'offsetY'], 'transform');
  const scale = assertPositiveNumber(transform.scale, 'transform.scale');
  const offsetX = hasOwn(transform, 'offsetX')
    ? assertFiniteNumber(transform.offsetX, 'transform.offsetX')
    : 0;
  const offsetY = hasOwn(transform, 'offsetY')
    ? assertFiniteNumber(transform.offsetY, 'transform.offsetY')
    : 0;
  return deepFreeze({ scale, offsetX, offsetY });
}

/** Contain-fit transform of canvas pixels into a viewport. */
export function computeContainTransform({ canvas, viewport } = {}) {
  const size = resolveCanvasSize(canvas);
  assertPlainObject(viewport, 'viewport');
  assertAllowedKeys(viewport, ['width', 'height'], 'viewport');
  const vw = assertPositiveNumber(viewport.width, 'viewport.width');
  const vh = assertPositiveNumber(viewport.height, 'viewport.height');
  const scale = Math.min(vw / size.width, vh / size.height);
  const offsetX = (vw - size.width * scale) / 2;
  const offsetY = (vh - size.height * scale) / 2;
  const viewportAspect = vw / vh;
  const canvasAspect = size.width / size.height;
  let fitMode = 'exact';
  if (viewportAspect > canvasAspect + EPSILON) fitMode = 'pillarbox';
  else if (viewportAspect < canvasAspect - EPSILON) fitMode = 'letterbox';
  return deepFreeze({ scale, offsetX, offsetY, fitMode });
}

/**
 * Compose contain fit with preview zoom/pan.
 * Zoom is relative to the fitted frame (1 = fit) and scales around the
 * viewport center; panX/panY are viewport-pixel offsets.
 */
export function composePreviewTransform({ canvas, viewport, zoom = 1, panX = 0, panY = 0 } = {}) {
  const size = resolveCanvasSize(canvas);
  const contain = computeContainTransform({ canvas: size, viewport });
  const zoomFactor = assertPositiveNumber(zoom, 'zoom');
  const panXValue = assertFiniteNumber(panX, 'panX');
  const panYValue = assertFiniteNumber(panY, 'panY');
  const scale = contain.scale * zoomFactor;
  const vw = viewport.width;
  const vh = viewport.height;
  const offsetX = vw / 2 - (size.width * scale) / 2 + panXValue;
  const offsetY = vh / 2 - (size.height * scale) / 2 + panYValue;
  return deepFreeze({ scale, offsetX, offsetY });
}

/** Map a canvas-space point to viewport space. */
export function transformPoint(point, transform) {
  assertPlainObject(point, 'point');
  const x = assertFiniteNumber(point.x, 'point.x');
  const y = assertFiniteNumber(point.y, 'point.y');
  const t = normalizeViewTransform(transform);
  return deepFreeze({ x: x * t.scale + t.offsetX, y: y * t.scale + t.offsetY });
}

/** Map a viewport-space point back to canvas space. */
export function inverseTransformPoint(point, transform) {
  assertPlainObject(point, 'point');
  const x = assertFiniteNumber(point.x, 'point.x');
  const y = assertFiniteNumber(point.y, 'point.y');
  const t = normalizeViewTransform(transform);
  return deepFreeze({
    x: (x - t.offsetX) / t.scale,
    y: (y - t.offsetY) / t.scale,
  });
}

function transformRect(rect, t) {
  const x = rect.x * t.scale + t.offsetX;
  const y = rect.y * t.scale + t.offsetY;
  const width = rect.width * t.scale;
  const height = rect.height * t.scale;
  return {
    id: rect.id,
    kind: rect.kind,
    ratio: rect.ratio,
    x,
    y,
    width,
    height,
    right: x + width,
    bottom: y + height,
    normalized: { ...rect.normalized },
  };
}

function transformLine(line, t) {
  return {
    id: line.id,
    kind: line.kind,
    orientation: line.orientation,
    x1: line.x1 * t.scale + t.offsetX,
    y1: line.y1 * t.scale + t.offsetY,
    x2: line.x2 * t.scale + t.offsetX,
    y2: line.y2 * t.scale + t.offsetY,
  };
}

/** Transform canvas-space guide geometry into viewport space. */
export function transformGuideGeometry(geometry, transform) {
  assertPlainObject(geometry, 'geometry');
  if (geometry.space !== 'canvas') {
    throw new RangeError('geometry: canvas-space geometry required');
  }
  const t = normalizeViewTransform(transform);
  const layers = {};
  for (const layer of OVERLAY_LAYERS) {
    const source = geometry.layers?.[layer];
    if (!source) throw new TypeError(`geometry.layers.${layer}: missing layer`);
    if (source.kind === 'safe') {
      layers[layer] = {
        id: source.id,
        kind: source.kind,
        visible: source.visible,
        rect: transformRect(source.rect, t),
      };
    } else {
      layers[layer] = {
        id: source.id,
        kind: source.kind,
        visible: source.visible,
        lines: source.lines.map((line) => transformLine(line, t)),
      };
    }
  }

  const visibleRects = [];
  const visibleLines = [];
  for (const layer of geometry.visibleLayers) {
    if (isSafeLayer(layer)) visibleRects.push(layers[layer].rect);
    else visibleLines.push(...layers[layer].lines);
  }

  return deepFreeze({
    space: 'viewport',
    sourceSpace: 'canvas',
    canvas: geometry.canvas,
    ratios: geometry.ratios,
    transform: t,
    layers,
    visibleLayers: [...geometry.visibleLayers],
    visibleRects,
    visibleLines,
  });
}

/**
 * Resolve full preview render model: canvas-space geometry (stable under
 * zoom/pan) plus viewport-space geometry (transformed) and draw payload.
 */
export function resolveSafeAreaGuideRender({
  state,
  viewport,
  transform,
  zoom,
  panX,
  panY,
} = {}) {
  const current = normalizeSafeAreaGuideState(state);
  assertPlainObject(viewport, 'viewport');
  assertAllowedKeys(viewport, ['width', 'height'], 'viewport');
  const vw = assertPositiveNumber(viewport.width, 'viewport.width');
  const vh = assertPositiveNumber(viewport.height, 'viewport.height');

  const viewTransform = resolveSafeAreaGuideTransform({
    canvas: current.canvas,
    viewport,
    transform,
    zoom,
    panX,
    panY,
  });

  const canvasSpace = computeCanvasGuideGeometry(current);
  const viewportSpace = transformGuideGeometry(canvasSpace, viewTransform);

  return deepFreeze({
    state: current,
    canvas: canvasSpace.canvas,
    viewport: { width: vw, height: vh },
    transform: viewTransform,
    canvasSpace,
    viewportSpace,
    visibleLayers: [...canvasSpace.visibleLayers],
    draw: {
      rects: viewportSpace.visibleRects,
      lines: viewportSpace.visibleLines,
      opacity: current.opacity,
      lineWidth: current.lineWidth,
    },
    exportExclude: true,
    affectsRenderOutput: false,
  });
}

// ---------------------------------------------------------------------------
// Zoom-aware viewport geometry
// ---------------------------------------------------------------------------

/**
 * Resolve a preview transform from either an explicit affine transform or a
 * viewport plus zoom/pan. Shared by render resolution and the geometry helpers
 * below so canvas-space guides stay fixed while viewport space follows zoom.
 */
export function resolveSafeAreaGuideTransform({
  canvas,
  viewport,
  transform,
  zoom,
  panX,
  panY,
} = {}) {
  const size = resolveCanvasSize(canvas);
  if (transform !== undefined && transform !== null) {
    return normalizeViewTransform(transform);
  }
  assertPlainObject(viewport, 'viewport');
  assertAllowedKeys(viewport, ['width', 'height'], 'viewport');
  const vw = assertPositiveNumber(viewport.width, 'viewport.width');
  const vh = assertPositiveNumber(viewport.height, 'viewport.height');
  return composePreviewTransform({
    canvas: size,
    viewport: { width: vw, height: vh },
    zoom: zoom === undefined ? 1 : zoom,
    panX: panX === undefined ? 0 : panX,
    panY: panY === undefined ? 0 : panY,
  });
}

/**
 * Canvas-size and zoom aware guide geometry in one call.
 * Canvas space is stable under zoom/pan; viewport space and the draw payload
 * follow the composed contain+zoom+pan transform.
 */
export function resolveSafeAreaGuideGeometry({
  state,
  viewport,
  transform,
  zoom,
  panX,
  panY,
} = {}) {
  const current = normalizeSafeAreaGuideState(state);
  const viewTransform = resolveSafeAreaGuideTransform({
    canvas: current.canvas,
    viewport,
    transform,
    zoom,
    panX,
    panY,
  });
  const canvasSpace = computeCanvasGuideGeometry(current);
  const viewportSpace = transformGuideGeometry(canvasSpace, viewTransform);
  return deepFreeze({
    state: current,
    canvas: canvasSpace.canvas,
    transform: viewTransform,
    canvasSpace,
    viewportSpace,
    visibleLayers: [...canvasSpace.visibleLayers],
    draw: {
      rects: viewportSpace.visibleRects,
      lines: viewportSpace.visibleLines,
      opacity: current.opacity,
      lineWidth: current.lineWidth,
    },
  });
}

/**
 * Re-resolve zoom-aware guide geometry from an explicit scale/offset transform
 * without rebuilding the state.
 */
export function computeZoomedGuideGeometry({
  state,
  scale,
  offsetX = 0,
  offsetY = 0,
} = {}) {
  const current = normalizeSafeAreaGuideState(state);
  const transform = normalizeViewTransform({ scale, offsetX, offsetY });
  const canvasSpace = computeCanvasGuideGeometry(current);
  const viewportSpace = transformGuideGeometry(canvasSpace, transform);
  return deepFreeze({
    space: 'viewport',
    transform,
    canvas: canvasSpace.canvas,
    layers: viewportSpace.layers,
    visibleLayers: [...viewportSpace.visibleLayers],
    visibleRects: viewportSpace.visibleRects,
    visibleLines: viewportSpace.visibleLines,
  });
}

// ---------------------------------------------------------------------------
// Serialization
// ---------------------------------------------------------------------------

export function serializeSafeAreaGuideState(state) {
  const current = normalizeSafeAreaGuideState(state);
  return JSON.stringify({ format: SAFE_AREA_GUIDE_FORMAT, state: current });
}

export function deserializeSafeAreaGuideState(serialized) {
  let data = serialized;
  if (typeof serialized === 'string') {
    try {
      data = JSON.parse(serialized);
    } catch {
      throw new RangeError('state: invalid JSON');
    }
  } else if (!isPlainObject(serialized)) {
    throw new TypeError('state: serialized string or object required');
  }
  assertPlainObject(data, 'state');
  let stateData = data;
  if (hasOwn(data, 'format')) {
    assertAllowedKeys(data, ['format', 'state'], 'serialized');
    if (data.format !== SAFE_AREA_GUIDE_FORMAT) {
      throw new RangeError(`serialized.format: unsupported format "${String(data.format)}"`);
    }
    stateData = data.state;
    assertPlainObject(stateData, 'serialized.state');
  }
  return normalizeSafeAreaGuideState(stateData);
}

// ---------------------------------------------------------------------------
// AI / API commands and recipes
// ---------------------------------------------------------------------------

function blockedResult(state, reason, message) {
  return {
    ok: false,
    status: 'blocked',
    blocked: true,
    reason,
    message,
    state,
    result: null,
  };
}

function appliedResult(state) {
  const summary = getSafeAreaGuideSummary(state);
  return {
    ok: true,
    status: 'applied',
    blocked: false,
    reason: null,
    message: null,
    state,
    result: {
      visibleLayers: [...summary.visibleLayers],
      activeCount: summary.activeCount,
      combinationKey: summary.combinationKey,
    },
  };
}

function validateLayerList(layers) {
  if (!Array.isArray(layers)) throw new TypeError('layers: array required');
  for (const layer of layers) assertLayer(layer, 'layers');
  return layers;
}

/** Execute one declarative command against the guide state. */
export function executeSafeAreaGuideCommand(state, command) {
  let current;
  try {
    current = normalizeSafeAreaGuideState(state);
  } catch (error) {
    return blockedResult(state, GUIDE_BLOCK_REASONS.INVALID_STATE, error.message);
  }

  if (!isPlainObject(command)) {
    return blockedResult(current, GUIDE_BLOCK_REASONS.INVALID_COMMAND, 'command: plain object required');
  }
  if (typeof command.type !== 'string' || command.type.length === 0) {
    return blockedResult(current, GUIDE_BLOCK_REASONS.INVALID_COMMAND, 'command.type: string required');
  }

  try {
    switch (command.type) {
      case 'toggle': {
        const layer = assertLayer(command.layer, 'command.layer');
        return appliedResult(toggleSafeAreaGuideLayer(current, layer));
      }
      case 'setVisible': {
        const layer = assertLayer(command.layer, 'command.layer');
        return appliedResult(setSafeAreaGuideLayerVisible(current, layer, command.visible));
      }
      case 'show': {
        const layers = validateLayerList(command.layers);
        let next = current;
        for (const layer of layers) next = setSafeAreaGuideLayerVisible(next, layer, true);
        return appliedResult(next);
      }
      case 'hide': {
        const layers = validateLayerList(command.layers);
        let next = current;
        for (const layer of layers) next = setSafeAreaGuideLayerVisible(next, layer, false);
        return appliedResult(next);
      }
      case 'only': {
        const layers = validateLayerList(command.layers);
        const nextVisible = {};
        for (const layer of OVERLAY_LAYERS) nextVisible[layer] = layers.includes(layer);
        return appliedResult(normalizeSafeAreaGuideState({ ...current, visible: nextVisible }));
      }
      case 'setCanvas':
        return appliedResult(setSafeAreaGuideCanvas(current, command.canvas));
      case 'setSafeRatio':
        return appliedResult(setSafeAreaGuideRatio(current, command.layer, command.ratio));
      case 'setOpacity':
        return appliedResult(setSafeAreaGuideOpacity(current, command.opacity));
      case 'setLineWidth':
        return appliedResult(setSafeAreaGuideLineWidth(current, command.lineWidth));
      case 'reset':
        return appliedResult(resetSafeAreaGuideState(current));
      default:
        return blockedResult(
          current,
          GUIDE_BLOCK_REASONS.UNKNOWN_COMMAND,
          `command.type: unknown command "${command.type}"`,
        );
    }
  } catch (error) {
    const reason =
      error instanceof RangeError && /layer/i.test(error.message)
        ? GUIDE_BLOCK_REASONS.INVALID_LAYER
        : GUIDE_BLOCK_REASONS.INVALID_INPUT;
    return blockedResult(current, reason, error.message);
  }
}

/** Run a sequence of commands, stopping at the first blocked step. */
export function runSafeAreaGuideRecipe(state, recipe) {
  let current;
  try {
    current = normalizeSafeAreaGuideState(state);
  } catch (error) {
    return {
      ok: false,
      status: 'blocked',
      blocked: true,
      reason: GUIDE_BLOCK_REASONS.INVALID_STATE,
      message: error.message,
      state,
      results: [],
      failedStepIndex: null,
    };
  }

  const steps =
    isPlainObject(recipe) && Array.isArray(recipe.steps)
      ? recipe.steps
      : Array.isArray(recipe)
        ? recipe
        : null;
  if (!steps) {
    return {
      ok: false,
      status: 'blocked',
      blocked: true,
      reason: GUIDE_BLOCK_REASONS.INVALID_RECIPE,
      message: 'recipe: array of commands or { steps } required',
      state: current,
      results: [],
      failedStepIndex: null,
    };
  }

  const results = [];
  for (let index = 0; index < steps.length; index += 1) {
    const outcome = executeSafeAreaGuideCommand(current, steps[index]);
    results.push(outcome);
    if (!outcome.ok) {
      return {
        ok: false,
        status: 'blocked',
        blocked: true,
        reason: outcome.reason,
        message: outcome.message,
        state: current,
        results,
        failedStepIndex: index,
      };
    }
    current = outcome.state;
  }

  return {
    ok: true,
    status: 'applied',
    blocked: false,
    reason: null,
    message: null,
    state: current,
    results,
    failedStepIndex: null,
  };
}

/** Machine-readable catalog for AI/API callers. */
export function describeSafeAreaGuideCatalog() {
  return deepFreeze({
    version: SAFE_AREA_GUIDE_VERSION,
    format: SAFE_AREA_GUIDE_FORMAT,
    scope: SAFE_AREA_GUIDE_SCOPE,
    layers: OVERLAY_LAYERS.map((layer) => {
      const meta = LAYER_META[layer];
      const entry = {
        id: layer,
        kind: meta.kind,
        icon: meta.icon,
        label: meta.label,
        shortLabel: meta.shortLabel,
        defaultVisible: DEFAULT_VISIBLE[layer],
      };
      if (isSafeLayer(layer)) entry.defaultRatio = DEFAULT_SAFE_RATIOS[layer];
      return entry;
    }),
    defaultRatios: { ...DEFAULT_SAFE_RATIOS },
    canvasPresets: Object.fromEntries(
      Object.entries(CANVAS_PRESETS).map(([key, size]) => [key, { width: size.width, height: size.height }]),
    ),
    defaults: {
      canvas: '16:9',
      opacity: SAFE_AREA_GUIDE_DEFAULT_OPACITY,
      lineWidth: DEFAULT_LINE_WIDTH,
      maxLineWidth: MAX_LINE_WIDTH,
    },
    commands: [
      'toggle',
      'setVisible',
      'show',
      'hide',
      'only',
      'setCanvas',
      'setSafeRatio',
      'setOpacity',
      'setLineWidth',
      'reset',
    ],
    blockReasons: { ...GUIDE_BLOCK_REASONS },
    notes: {
      previewOnly: true,
      affectsRenderOutput: false,
      coordinates: 'canvas-space geometry is stable under preview zoom/pan; viewport-space geometry applies transform',
    },
  });
}
