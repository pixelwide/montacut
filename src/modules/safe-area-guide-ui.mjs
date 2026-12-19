/**
 * Monta Cut — safe-area / guide overlay UI preparation module.
 *
 * Pure, DOM-independent state + geometry + collision helpers.
 * All coordinates returned in preview pixels are derived from a deterministic
 * "contain" fit of the canvas into the preview (letterbox / pillarbox).
 */

export const STATE_VERSION = 1;

export const OVERLAY_KINDS = Object.freeze([
  'actionSafe',
  'titleSafe',
  'subtitleSafe',
  'centerCrosshair',
  'thirdsGrid',
  'platformUi',
  'customMargin',
]);

export const SAFE_KINDS = Object.freeze(['actionSafe', 'titleSafe', 'subtitleSafe']);

export const DISPLAY_MODES = Object.freeze(['overlap', 'exclusive']);

export const COLOR_TOKENS = Object.freeze({
  white: '#ffffff',
  black: '#000000',
  red: '#ff3b30',
  amber: '#ffb020',
  cyan: '#32d5ff',
  magenta: '#ff2d92',
});

export const DEFAULT_COLOR_TOKEN = 'white';
export const DEFAULT_OPACITY = 0.75;
export const DEFAULT_MARGIN_PERCENT = 5;
export const DEFAULT_PLATFORM = 'shorts';
export const MIN_MARGIN_PERCENT = 0;
export const MAX_MARGIN_PERCENT = 50;

export const PLATFORM_PRESETS = Object.freeze({
  shorts: Object.freeze({
    id: 'shorts',
    label: 'YouTube Shorts',
    supportedAspects: Object.freeze(['9:16']),
    regions: Object.freeze([
      Object.freeze({ id: 'topBar', x: 0, y: 0, width: 1, height: 0.07 }),
      Object.freeze({ id: 'rightRail', x: 0.82, y: 0.42, width: 0.18, height: 0.36 }),
      Object.freeze({ id: 'bottomInfo', x: 0, y: 0.78, width: 1, height: 0.22 }),
    ]),
  }),
  reels: Object.freeze({
    id: 'reels',
    label: 'Instagram Reels',
    supportedAspects: Object.freeze(['9:16']),
    regions: Object.freeze([
      Object.freeze({ id: 'topBar', x: 0, y: 0, width: 1, height: 0.08 }),
      Object.freeze({ id: 'rightRail', x: 0.8, y: 0.4, width: 0.2, height: 0.4 }),
      Object.freeze({ id: 'bottomInfo', x: 0, y: 0.76, width: 1, height: 0.24 }),
    ]),
  }),
  tiktok: Object.freeze({
    id: 'tiktok',
    label: 'TikTok',
    supportedAspects: Object.freeze(['9:16']),
    regions: Object.freeze([
      Object.freeze({ id: 'topBar', x: 0, y: 0, width: 1, height: 0.07 }),
      Object.freeze({ id: 'rightRail', x: 0.82, y: 0.38, width: 0.18, height: 0.42 }),
      Object.freeze({ id: 'bottomInfo', x: 0, y: 0.74, width: 1, height: 0.26 }),
    ]),
  }),
});

const SAFE_RECTS = Object.freeze({
  actionSafe: Object.freeze({ x: 0.05, y: 0.05, width: 0.9, height: 0.9 }),
  titleSafe: Object.freeze({ x: 0.1, y: 0.1, width: 0.8, height: 0.8 }),
  subtitleSafe: Object.freeze({ x: 0.1, y: 0.6, width: 0.8, height: 0.25 }),
});

const EPSILON = 1e-9;
const DEFAULT_CANVAS = Object.freeze({ width: 1920, height: 1080 });

const DEFAULT_ENABLED = Object.freeze({
  actionSafe: true,
  titleSafe: true,
  subtitleSafe: false,
  centerCrosshair: false,
  thirdsGrid: false,
  platformUi: false,
  customMargin: false,
});

// ---------------------------------------------------------------------------
// Small numeric helpers
// ---------------------------------------------------------------------------

function round(value, digits = 3) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function round6(value) {
  return round(value, 6);
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isKind(kind) {
  return OVERLAY_KINDS.includes(kind);
}

function isSafeKind(kind) {
  return SAFE_KINDS.includes(kind);
}

function normalizeBool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

function normalizeNumber(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

// ---------------------------------------------------------------------------
// Canvas / aspect helpers
// ---------------------------------------------------------------------------

function gcd(a, b) {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

export function normalizeCanvasSize(canvas) {
  const rawWidth = isPlainObject(canvas) ? canvas.width : undefined;
  const rawHeight = isPlainObject(canvas) ? canvas.height : undefined;
  if (
    typeof rawWidth === 'number' &&
    Number.isFinite(rawWidth) &&
    rawWidth > 0 &&
    typeof rawHeight === 'number' &&
    Number.isFinite(rawHeight) &&
    rawHeight > 0
  ) {
    return {
      width: rawWidth,
      height: rawHeight,
      valid: true,
      warning: null,
    };
  }
  return {
    width: DEFAULT_CANVAS.width,
    height: DEFAULT_CANVAS.height,
    valid: false,
    warning: 'invalid-canvas-size',
  };
}

export function describeAspect(canvas) {
  const normalized = normalizeCanvasSize(canvas);
  const width = normalized.width;
  const height = normalized.height;
  const ratio = width / height;
  const divisor = gcd(width, height);
  const aspectLabel = `${Math.round(width / divisor)}:${Math.round(height / divisor)}`;
  let orientation = 'square';
  if (ratio < 1 - 1e-9) orientation = 'portrait';
  else if (ratio > 1 + 1e-9) orientation = 'landscape';
  return {
    width,
    height,
    ratio: round6(ratio),
    aspectLabel,
    orientation,
  };
}

export function isAspectSupported(aspectLabel, preset) {
  const supported = preset?.supportedAspects;
  if (!Array.isArray(supported) || supported.length === 0) return true;
  return supported.includes(aspectLabel);
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

function defaultStateObject() {
  return {
    version: STATE_VERSION,
    mode: 'overlap',
    activeKind: null,
    opacity: DEFAULT_OPACITY,
    colorToken: DEFAULT_COLOR_TOKEN,
    marginPercent: DEFAULT_MARGIN_PERCENT,
    platform: DEFAULT_PLATFORM,
    enabled: { ...DEFAULT_ENABLED },
  };
}

export function normalizeOverlayState(input) {
  const base = defaultStateObject();
  if (!isPlainObject(input)) return base;

  const mode = DISPLAY_MODES.includes(input.mode) ? input.mode : base.mode;
  const enabled = { ...DEFAULT_ENABLED };
  if (isPlainObject(input.enabled)) {
    for (const kind of OVERLAY_KINDS) {
      enabled[kind] = normalizeBool(input.enabled[kind], enabled[kind]);
    }
  }

  const activeKind =
    typeof input.activeKind === 'string' && isKind(input.activeKind)
      ? input.activeKind
      : null;

  const opacity = round6(clamp(normalizeNumber(input.opacity, base.opacity), 0, 1));
  const colorToken =
    typeof input.colorToken === 'string' && Object.hasOwn(COLOR_TOKENS, input.colorToken)
      ? input.colorToken
      : base.colorToken;
  const marginPercent = round6(
    clamp(
      normalizeNumber(input.marginPercent, base.marginPercent),
      MIN_MARGIN_PERCENT,
      MAX_MARGIN_PERCENT,
    ),
  );
  const platform =
    typeof input.platform === 'string' && Object.hasOwn(PLATFORM_PRESETS, input.platform)
      ? input.platform
      : base.platform;

  return {
    version: STATE_VERSION,
    mode,
    activeKind,
    opacity,
    colorToken,
    marginPercent,
    platform,
    enabled,
  };
}

export function createOverlayState(overrides = {}) {
  const state = normalizeOverlayState(overrides);
  if (state.mode === 'exclusive' && state.activeKind === null) {
    const firstEnabled = OVERLAY_KINDS.find((kind) => state.enabled[kind]);
    state.activeKind = firstEnabled ?? null;
  }
  return state;
}

export function getVisibleKinds(state) {
  const normalized = normalizeOverlayState(state);
  if (normalized.mode === 'exclusive') {
    if (normalized.activeKind && normalized.enabled[normalized.activeKind]) {
      return [normalized.activeKind];
    }
    return [];
  }
  return OVERLAY_KINDS.filter((kind) => normalized.enabled[kind]);
}

export function setOverlayEnabled(state, kind, enabled) {
  const normalized = normalizeOverlayState(state);
  if (!isKind(kind)) return normalized;
  const next = {
    ...normalized,
    enabled: { ...normalized.enabled, [kind]: Boolean(enabled) },
  };
  if (normalized.mode === 'exclusive') {
    if (enabled) next.activeKind = kind;
    else if (next.activeKind === kind) next.activeKind = null;
  }
  return next;
}

export function toggleOverlay(state, kind) {
  const normalized = normalizeOverlayState(state);
  if (!isKind(kind)) return normalized;
  return setOverlayEnabled(normalized, kind, !normalized.enabled[kind]);
}

export function setActiveOverlay(state, kind) {
  const normalized = normalizeOverlayState(state);
  if (kind === null || kind === undefined) {
    return { ...normalized, activeKind: null };
  }
  if (!isKind(kind)) return normalized;
  return {
    ...normalized,
    activeKind: kind,
    enabled: { ...normalized.enabled, [kind]: true },
  };
}

export function setDisplayMode(state, mode) {
  const normalized = normalizeOverlayState(state);
  if (!DISPLAY_MODES.includes(mode)) return normalized;
  if (mode === normalized.mode) return normalized;
  if (mode === 'exclusive') {
    const firstEnabled = OVERLAY_KINDS.find((kind) => normalized.enabled[kind]);
    return { ...normalized, mode, activeKind: firstEnabled ?? null };
  }
  return { ...normalized, mode: 'overlap', activeKind: null };
}

export function setOpacity(state, opacity) {
  const normalized = normalizeOverlayState(state);
  return {
    ...normalized,
    opacity: round6(clamp(normalizeNumber(opacity, normalized.opacity), 0, 1)),
  };
}

export function setColorToken(state, colorToken) {
  const normalized = normalizeOverlayState(state);
  if (typeof colorToken !== 'string' || !Object.hasOwn(COLOR_TOKENS, colorToken)) {
    return normalized;
  }
  return { ...normalized, colorToken };
}

export function setMarginPercent(state, marginPercent) {
  const normalized = normalizeOverlayState(state);
  return {
    ...normalized,
    marginPercent: round6(
      clamp(
        normalizeNumber(marginPercent, normalized.marginPercent),
        MIN_MARGIN_PERCENT,
        MAX_MARGIN_PERCENT,
      ),
    ),
  };
}

export function setPlatform(state, platform) {
  const normalized = normalizeOverlayState(state);
  if (typeof platform !== 'string' || !Object.hasOwn(PLATFORM_PRESETS, platform)) {
    return normalized;
  }
  return { ...normalized, platform };
}

// ---------------------------------------------------------------------------
// Serialization / restore
// ---------------------------------------------------------------------------

export function serializeState(state) {
  const normalized = normalizeOverlayState(state);
  const ordered = {
    version: STATE_VERSION,
    mode: normalized.mode,
    activeKind: normalized.activeKind,
    opacity: normalized.opacity,
    colorToken: normalized.colorToken,
    marginPercent: normalized.marginPercent,
    platform: normalized.platform,
    enabled: {},
  };
  for (const kind of OVERLAY_KINDS) {
    ordered.enabled[kind] = normalized.enabled[kind];
  }
  return JSON.stringify(ordered);
}

export function restoreState(serialized) {
  let parsed = serialized;
  if (typeof serialized === 'string') {
    try {
      parsed = JSON.parse(serialized);
    } catch {
      return defaultStateObject();
    }
  }
  return normalizeOverlayState(parsed);
}

// ---------------------------------------------------------------------------
// Declarative recipe (for AI / API callers)
// ---------------------------------------------------------------------------

export function applyOverlayRecipe(state, recipe = {}) {
  let next = normalizeOverlayState(state);
  if (!isPlainObject(recipe)) return next;

  if (recipe.reset === true) {
    next = defaultStateObject();
  }

  if (isPlainObject(recipe.enabled)) {
    for (const kind of OVERLAY_KINDS) {
      if (typeof recipe.enabled[kind] === 'boolean') {
        next = setOverlayEnabled(next, kind, recipe.enabled[kind]);
      }
    }
  }

  if (Array.isArray(recipe.show)) {
    for (const kind of recipe.show) {
      if (isKind(kind)) next = setOverlayEnabled(next, kind, true);
    }
  }

  if (Array.isArray(recipe.hide)) {
    for (const kind of recipe.hide) {
      if (isKind(kind)) next = setOverlayEnabled(next, kind, false);
    }
  }

  if (Array.isArray(recipe.toggle)) {
    for (const kind of recipe.toggle) {
      if (isKind(kind)) next = toggleOverlay(next, kind);
    }
  }

  if (typeof recipe.mode === 'string' && DISPLAY_MODES.includes(recipe.mode)) {
    next = setDisplayMode(next, recipe.mode);
  }

  const active = recipe.active ?? recipe.activeKind;
  if (active === null) next = setActiveOverlay(next, null);
  else if (typeof active === 'string' && isKind(active)) {
    next = setActiveOverlay(next, active);
  }

  const opacity = recipe.opacity;
  if (typeof opacity === 'number' && Number.isFinite(opacity)) {
    next = setOpacity(next, opacity);
  }

  const color = recipe.color ?? recipe.colorToken;
  if (typeof color === 'string' && Object.hasOwn(COLOR_TOKENS, color)) {
    next = setColorToken(next, color);
  }

  const margin = recipe.marginPercent ?? recipe.margin;
  if (typeof margin === 'number' && Number.isFinite(margin)) {
    next = setMarginPercent(next, margin);
  }

  if (typeof recipe.platform === 'string' && Object.hasOwn(PLATFORM_PRESETS, recipe.platform)) {
    next = setPlatform(next, recipe.platform);
  }

  return next;
}

export function describeOverlayCatalog() {
  return {
    version: STATE_VERSION,
    kinds: OVERLAY_KINDS.map((kind) => ({
      kind,
      safe: isSafeKind(kind),
      defaultEnabled: DEFAULT_ENABLED[kind],
    })),
    displayModes: [...DISPLAY_MODES],
    colorTokens: { ...COLOR_TOKENS },
    defaultColorToken: DEFAULT_COLOR_TOKEN,
    defaultOpacity: DEFAULT_OPACITY,
    defaultMarginPercent: DEFAULT_MARGIN_PERCENT,
    marginPercentRange: [MIN_MARGIN_PERCENT, MAX_MARGIN_PERCENT],
    platforms: Object.values(PLATFORM_PRESETS).map((preset) => ({
      id: preset.id,
      label: preset.label,
      supportedAspects: [...preset.supportedAspects],
      regions: preset.regions.map((region) => ({ ...region })),
    })),
    defaultPlatform: DEFAULT_PLATFORM,
    unsupportedPlatformAspectRule:
      'Platform UI regions are normalized to the 9:16 reference. On other aspects the default policy projects the same normalized regions and flags unsupportedAspect=true; policy "hide" omits platform UI rects.',
    recipeFields: [
      'reset',
      'enabled',
      'show',
      'hide',
      'toggle',
      'mode',
      'active',
      'opacity',
      'color',
      'marginPercent',
      'platform',
    ],
  };
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export function computePreviewFrame({ canvas, preview } = {}) {
  const canvasInfo = normalizeCanvasSize(canvas);
  const warnings = [];
  if (canvasInfo.warning) warnings.push(canvasInfo.warning);

  const rawPW = isPlainObject(preview) ? preview.width : undefined;
  const rawPH = isPlainObject(preview) ? preview.height : undefined;
  const pw =
    typeof rawPW === 'number' && Number.isFinite(rawPW) && rawPW > 0 ? rawPW : 0;
  const ph =
    typeof rawPH === 'number' && Number.isFinite(rawPH) && rawPH > 0 ? rawPH : 0;

  const canvasAspect = canvasInfo.width / canvasInfo.height;

  if (pw === 0 || ph === 0) {
    warnings.push('empty-preview');
    return {
      canvas: {
        width: canvasInfo.width,
        height: canvasInfo.height,
        aspect: round6(canvasAspect),
      },
      preview: { width: pw, height: ph },
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      scale: 0,
      fitMode: 'empty',
      empty: true,
      letterbox: { top: 0, bottom: 0 },
      pillarbox: { left: 0, right: 0 },
      warnings,
    };
  }

  const scale = Math.min(pw / canvasInfo.width, ph / canvasInfo.height);
  const frameWidth = round(canvasInfo.width * scale);
  const frameHeight = round(canvasInfo.height * scale);
  const x = round((pw - frameWidth) / 2);
  const y = round((ph - frameHeight) / 2);

  const previewAspect = pw / ph;
  let fitMode = 'exact';
  if (Math.abs(previewAspect - canvasAspect) > 1e-6) {
    fitMode = previewAspect > canvasAspect ? 'pillarbox' : 'letterbox';
  }

  const horizontalOffset = Math.max(0, x);
  const verticalOffset = Math.max(0, y);

  return {
    canvas: {
      width: canvasInfo.width,
      height: canvasInfo.height,
      aspect: round6(canvasAspect),
    },
    preview: { width: pw, height: ph },
    x,
    y,
    width: frameWidth,
    height: frameHeight,
    scale: round6(scale),
    fitMode,
    empty: false,
    letterbox: {
      top: fitMode === 'letterbox' ? verticalOffset : 0,
      bottom: fitMode === 'letterbox' ? round(ph - frameHeight - verticalOffset) : 0,
    },
    pillarbox: {
      left: fitMode === 'pillarbox' ? horizontalOffset : 0,
      right: fitMode === 'pillarbox' ? round(pw - frameWidth - horizontalOffset) : 0,
    },
    warnings,
  };
}

function roundNormalizedRect(rect) {
  return {
    x: round6(rect.x),
    y: round6(rect.y),
    width: round6(rect.width),
    height: round6(rect.height),
  };
}

function normalizedRectFromInset(inset) {
  return roundNormalizedRect({
    x: inset.left,
    y: inset.top,
    width: 1 - inset.left - inset.right,
    height: 1 - inset.top - inset.bottom,
  });
}

function rectFromMarginPercent(marginPercent) {
  const m = clamp(marginPercent, MIN_MARGIN_PERCENT, MAX_MARGIN_PERCENT) / 100;
  return roundNormalizedRect({
    x: m,
    y: m,
    width: Math.max(0, 1 - m * 2),
    height: Math.max(0, 1 - m * 2),
  });
}

function toPixelRect(frame, normalized, id) {
  return {
    id,
    x: round(frame.x + normalized.x * frame.width),
    y: round(frame.y + normalized.y * frame.height),
    width: round(normalized.width * frame.width),
    height: round(normalized.height * frame.height),
    normalized: roundNormalizedRect(normalized),
  };
}

function toPixelLine(frame, normalized, id) {
  return {
    id,
    x1: round(frame.x + normalized.x1 * frame.width),
    y1: round(frame.y + normalized.y1 * frame.height),
    x2: round(frame.x + normalized.x2 * frame.width),
    y2: round(frame.y + normalized.y2 * frame.height),
    normalized: {
      x1: round6(normalized.x1),
      y1: round6(normalized.y1),
      x2: round6(normalized.x2),
      y2: round6(normalized.y2),
    },
  };
}

function getSafeNormalizedRect(kind) {
  return SAFE_RECTS[kind] ?? null;
}

function platformRegionsFor(state, aspectLabel, policy) {
  const preset = PLATFORM_PRESETS[state.platform] ?? PLATFORM_PRESETS[DEFAULT_PLATFORM];
  const supportedAspect = isAspectSupported(aspectLabel, preset);
  let regions = preset.regions;
  let aspectSupport = supportedAspect ? 'native' : 'fallback-normalized';
  let warning = null;

  if (!supportedAspect) {
    if (policy === 'hide') {
      regions = [];
      aspectSupport = 'hidden';
    }
    warning = 'platform-aspect-fallback';
  }

  return {
    platform: preset.id,
    label: preset.label,
    supportedAspects: [...preset.supportedAspects],
    supportedAspect,
    aspectSupport,
    warning,
    regions,
  };
}

export function computeOverlayGeometry({
  canvas,
  preview,
  state,
  platformAspectPolicy = 'normalized',
} = {}) {
  const normalizedState = normalizeOverlayState(state);
  const frame = computePreviewFrame({ canvas, preview });
  const aspect = describeAspect(canvas);
  const warnings = [...frame.warnings];
  const visibleKinds = getVisibleKinds(normalizedState);
  const color = COLOR_TOKENS[normalizedState.colorToken];

  const overlays = {};

  for (const kind of OVERLAY_KINDS) {
    const visible = visibleKinds.includes(kind);
    let rects = [];
    let lines = [];
    let meta = {};

    if (isSafeKind(kind)) {
      const normalized = getSafeNormalizedRect(kind);
      rects = [toPixelRect(frame, normalized, `${kind}-area`)];
      meta = { marginRule: 'fixed-safe-inset' };
    } else if (kind === 'customMargin') {
      const normalized = rectFromMarginPercent(normalizedState.marginPercent);
      rects = [toPixelRect(frame, normalized, 'customMargin-area')];
      meta = { marginPercent: normalizedState.marginPercent };
    } else if (kind === 'centerCrosshair') {
      lines = [
        toPixelLine(
          frame,
          { x1: 0, y1: 0.5, x2: 1, y2: 0.5 },
          'centerCrosshair-horizontal',
        ),
        toPixelLine(
          frame,
          { x1: 0.5, y1: 0, x2: 0.5, y2: 1 },
          'centerCrosshair-vertical',
        ),
      ];
      meta = {};
    } else if (kind === 'thirdsGrid') {
      lines = [
        toPixelLine(
          frame,
          { x1: 1 / 3, y1: 0, x2: 1 / 3, y2: 1 },
          'thirdsGrid-vertical-1',
        ),
        toPixelLine(
          frame,
          { x1: 2 / 3, y1: 0, x2: 2 / 3, y2: 1 },
          'thirdsGrid-vertical-2',
        ),
        toPixelLine(
          frame,
          { x1: 0, y1: 1 / 3, x2: 1, y2: 1 / 3 },
          'thirdsGrid-horizontal-1',
        ),
        toPixelLine(
          frame,
          { x1: 0, y1: 2 / 3, x2: 1, y2: 2 / 3 },
          'thirdsGrid-horizontal-2',
        ),
      ];
      meta = {};
    } else if (kind === 'platformUi') {
      const platform = platformRegionsFor(
        normalizedState,
        aspect.aspectLabel,
        platformAspectPolicy,
      );
      rects = platform.regions.map((region) =>
        toPixelRect(frame, region, `platformUi-${region.id}`),
      );
      meta = platform;
      if (platform.warning) warnings.push(platform.warning);
    }

    overlays[kind] = {
      kind,
      visible,
      colorToken: normalizedState.colorToken,
      color,
      opacity: normalizedState.opacity,
      rects,
      lines,
      meta,
    };
  }

  return {
    canvas: aspect,
    preview: { ...frame.preview },
    frame,
    state: normalizedState,
    visibleKinds,
    overlays,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Occlusion detection
// ---------------------------------------------------------------------------

function normalizeElementRect(element, options) {
  if (!isPlainObject(element)) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  let x = normalizeNumber(element.x, 0);
  let y = normalizeNumber(element.y, 0);
  let width = normalizeNumber(element.width, 0);
  let height = normalizeNumber(element.height, 0);
  if (width < 0) {
    x += width;
    width = -width;
  }
  if (height < 0) {
    y += height;
    height = -height;
  }

  const space = element.space ?? options.space ?? 'normalized';
  if (space === 'canvas') {
    const canvas = normalizeCanvasSize(options.canvas);
    x /= canvas.width;
    y /= canvas.height;
    width /= canvas.width;
    height /= canvas.height;
  }

  const left = clamp(x, 0, 1);
  const top = clamp(y, 0, 1);
  const right = clamp(x + width, 0, 1);
  const bottom = clamp(y + height, 0, 1);

  return {
    x: left,
    y: top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

function intersection(a, b) {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  const width = Math.max(0, right - left);
  const height = Math.max(0, bottom - top);
  return {
    x: round6(left),
    y: round6(top),
    width: round6(width),
    height: round6(height),
    area: width * height,
  };
}

function subtractRect(a, b) {
  const inter = intersection(a, b);
  if (inter.width <= EPSILON || inter.height <= EPSILON) {
    return a.width > 0 && a.height > 0 ? [roundNormalizedRect(a)] : [];
  }
  const pieces = [];
  const aRight = a.x + a.width;
  const aBottom = a.y + a.height;
  const bRight = b.x + b.width;
  const bBottom = b.y + b.height;

  const topEnd = Math.min(aBottom, b.y);
  if (a.y < topEnd) {
    pieces.push(
      roundNormalizedRect({
        x: a.x,
        y: a.y,
        width: a.width,
        height: topEnd - a.y,
      }),
    );
  }
  const bottomStart = Math.max(a.y, bBottom);
  if (bottomStart < aBottom) {
    pieces.push(
      roundNormalizedRect({
        x: a.x,
        y: bottomStart,
        width: a.width,
        height: aBottom - bottomStart,
      }),
    );
  }
  const midTop = Math.max(a.y, b.y);
  const midBottom = Math.min(aBottom, bBottom);
  if (midTop < midBottom) {
    const leftEnd = Math.min(aRight, b.x);
    if (a.x < leftEnd) {
      pieces.push(
        roundNormalizedRect({
          x: a.x,
          y: midTop,
          width: leftEnd - a.x,
          height: midBottom - midTop,
        }),
      );
    }
    const rightStart = Math.max(a.x, bRight);
    if (rightStart < aRight) {
      pieces.push(
        roundNormalizedRect({
          x: rightStart,
          y: midTop,
          width: aRight - rightStart,
          height: midBottom - midTop,
        }),
      );
    }
  }
  return pieces.filter((piece) => piece.width > 0 && piece.height > 0);
}

function collisionSort(a, b) {
  const order = { 'platform-ui': 0, 'safe-outside': 1 };
  const ao = order[a.type] ?? 99;
  const bo = order[b.type] ?? 99;
  if (ao !== bo) return ao - bo;
  if (a.zoneId < b.zoneId) return -1;
  if (a.zoneId > b.zoneId) return 1;
  return 0;
}

export function detectOcclusions({
  state,
  elements = [],
  canvas,
  space = 'normalized',
  includePlatformUi = true,
  includeSafe = true,
  safeKinds = ['actionSafe'],
  platformAspectPolicy = 'normalized',
} = {}) {
  const normalizedState = normalizeOverlayState(state);
  const aspect = describeAspect(canvas);
  const list = Array.isArray(elements) ? elements : [];
  const validSafeKinds = Array.isArray(safeKinds)
    ? safeKinds.filter((kind) => isSafeKind(kind))
    : [];

  const platform = platformRegionsFor(
    normalizedState,
    aspect.aspectLabel,
    platformAspectPolicy,
  );

  const results = [];

  for (let index = 0; index < list.length; index += 1) {
    const element = list[index];
    const rect = normalizeElementRect(element, { space, canvas });
    const area = rect.width * rect.height;
    const collisions = [];

    if (area > EPSILON) {
      if (includePlatformUi) {
        for (const region of platform.regions) {
          const inter = intersection(rect, region);
          if (inter.area > EPSILON) {
            collisions.push({
              type: 'platform-ui',
              zoneId: region.id,
              platform: platform.platform,
              overlapArea: round6(inter.area),
              overlapRatio: round6(inter.area / area),
              overlapRect: roundNormalizedRect(inter),
            });
          }
        }
      }

      if (includeSafe) {
        for (const safeKind of validSafeKinds) {
          const safeRect = getSafeNormalizedRect(safeKind);
          const inter = intersection(rect, safeRect);
          const outsideArea = Math.max(0, area - inter.area);
          if (outsideArea > EPSILON) {
            const outsideRects = subtractRect(rect, safeRect);
            collisions.push({
              type: 'safe-outside',
              zoneId: `${safeKind}-outside`,
              safeKind,
              overlapArea: round6(outsideArea),
              overlapRatio: round6(outsideArea / area),
              overlapRects: outsideRects,
            });
          }
        }
      }
    }

    collisions.sort(collisionSort);

    const maxOverlapRatio = collisions.reduce(
      (max, collision) => Math.max(max, collision.overlapRatio),
      0,
    );

    const elementId =
      typeof element?.id === 'string' && element.id.length > 0
        ? element.id
        : `element-${index}`;

    results.push({
      index,
      elementId,
      rect: roundNormalizedRect(rect),
      area: round6(area),
      collisions,
      overlapsPlatformUi: collisions.some((c) => c.type === 'platform-ui'),
      outsideSafe: collisions.some((c) => c.type === 'safe-outside'),
      maxOverlapRatio: round6(maxOverlapRatio),
    });
  }

  return results;
}
