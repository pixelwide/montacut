// MontaCut preview zoom / pan pure module.
// No DOM, no I/O, no platform APIs. Sizes and offsets are CSS px.
// Preview zoom/pan is preview-only state: it never changes render output coordinates.
// Every state transition returns a new JSON-serializable object.

export const PREVIEW_ZOOM_PAN_VERSION = 1;
export const PREVIEW_ZOOM_PAN_SCOPE = 'preview-only';
export const PREVIEW_ZOOM_FIT_PRESET_ID = 'fit';
export const MAX_ZOOM_SCALE = 4;

export const PREVIEW_ZOOM_PRESETS = Object.freeze([
  Object.freeze({ id: 'fit', label: '맞춤', percent: null, scale: null }),
  Object.freeze({ id: '50', label: '50%', percent: 50, scale: 0.5 }),
  Object.freeze({ id: '100', label: '100%', percent: 100, scale: 1 }),
  Object.freeze({ id: '200', label: '200%', percent: 200, scale: 2 }),
  Object.freeze({ id: '400', label: '400%', percent: 400, scale: 4 }),
]);

export const PREVIEW_ZOOM_PRESET_IDS = Object.freeze(
  PREVIEW_ZOOM_PRESETS.map((preset) => preset.id),
);

export const PREVIEW_ZOOM_BLOCK_REASONS = Object.freeze({
  INVALID_STATE: 'INVALID_STATE',
  INVALID_COMMAND: 'INVALID_COMMAND',
  UNKNOWN_COMMAND: 'UNKNOWN_COMMAND',
  INVALID_INPUT: 'INVALID_INPUT',
  INVALID_RECIPE: 'INVALID_RECIPE',
});

const EPS = 1e-9;
const PRESET_BY_ID = new Map(PREVIEW_ZOOM_PRESETS.map((preset) => [preset.id, preset]));
const PERCENT_PRESET_IDS = new Set(['50', '100', '200', '400']);
const CUSTOM_PRESET_ID = 'custom';

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function assertFinite(value, label) {
  if (typeof value !== 'number') {
    throw new TypeError(`${label}: number required`);
  }
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label}: finite number required`);
  }
  return value;
}

function assertPositive(value, label) {
  assertFinite(value, label);
  if (value <= 0) {
    throw new RangeError(`${label}: must be > 0`);
  }
  return value;
}

function normalizeViewport(input, label = 'viewport') {
  if (!isPlainObject(input)) {
    throw new TypeError(`${label}: object required`);
  }
  return {
    sourceWidth: assertPositive(input.sourceWidth, `${label}.sourceWidth`),
    sourceHeight: assertPositive(input.sourceHeight, `${label}.sourceHeight`),
    viewportWidth: assertPositive(input.viewportWidth, `${label}.viewportWidth`),
    viewportHeight: assertPositive(input.viewportHeight, `${label}.viewportHeight`),
  };
}

function viewportOf(state) {
  return normalizeViewport(state, 'state');
}

/** Contain-fit scale: the largest scale that fits the whole frame inside the viewport. */
export function computeFitScale(viewport) {
  const { sourceWidth, sourceHeight, viewportWidth, viewportHeight } =
    normalizeViewport(viewport);
  return Math.min(viewportWidth / sourceWidth, viewportHeight / sourceHeight);
}

/** Zoom scale bounds: cannot zoom out past fit, cannot zoom in past 400%. */
export function getZoomBounds(viewport) {
  const fitScale = computeFitScale(viewport);
  return {
    minScale: fitScale,
    maxScale: Math.max(MAX_ZOOM_SCALE, fitScale),
  };
}

/** Clamp a requested scale into the fit..400% bounds. */
export function clampZoomScale(scale, viewport) {
  const value = assertPositive(scale, 'scale');
  const { minScale, maxScale } = getZoomBounds(viewport);
  return Math.min(maxScale, Math.max(minScale, value));
}

/** Resolve a preset id ('fit' | '50' | '100' | '200' | '400') to an absolute scale. */
export function resolveZoomPreset(presetId, viewport) {
  if (typeof presetId !== 'string') {
    throw new TypeError('presetId: string required');
  }
  const preset = PRESET_BY_ID.get(presetId);
  if (!preset) {
    throw new RangeError(`presetId: unknown preset "${presetId}"`);
  }
  const fitScale = computeFitScale(viewport);
  const scale = preset.scale === null ? fitScale : preset.scale;
  return clampZoomScale(scale, viewport);
}

/** Pick the nearest preset id for a scale (percent presets, then 'fit', else 'custom'). */
export function findNearestZoomPresetId(scale, viewport) {
  const value = assertPositive(scale, 'scale');
  const fitScale = computeFitScale(viewport);
  if (Math.abs(value - fitScale) <= EPS) {
    return PREVIEW_ZOOM_FIT_PRESET_ID;
  }
  let bestId = PREVIEW_ZOOM_FIT_PRESET_ID;
  let bestDiff = Math.abs(value - fitScale);
  const seen = new Set([fitScale]);
  for (const preset of PREVIEW_ZOOM_PRESETS) {
    if (preset.scale === null) continue;
    const clamped = clampZoomScale(preset.scale, viewport);
    if ([...seen].some((seenScale) => Math.abs(seenScale - clamped) <= EPS)) continue;
    seen.add(clamped);
    const diff = Math.abs(value - clamped);
    if (diff <= EPS) return preset.id;
    if (diff < bestDiff - EPS) {
      bestDiff = diff;
      bestId = preset.id;
    }
  }
  return bestId;
}

/** Pan limits for a scale. When content is smaller than the viewport on an axis it stays centered. */
export function computePanLimits(scale, viewport) {
  const vp = normalizeViewport(viewport);
  const clampedScale = clampZoomScale(scale, vp);
  const contentWidth = vp.sourceWidth * clampedScale;
  const contentHeight = vp.sourceHeight * clampedScale;
  const axis = (contentSize, viewportSize) => {
    if (contentSize >= viewportSize - EPS) {
      return {
        min: viewportSize - contentSize,
        max: 0,
        canPan: true,
        centered: (viewportSize - contentSize) / 2,
      };
    }
    const centered = (viewportSize - contentSize) / 2;
    return { min: centered, max: centered, canPan: false, centered };
  };
  const x = axis(contentWidth, vp.viewportWidth);
  const y = axis(contentHeight, vp.viewportHeight);
  return {
    minX: x.min,
    maxX: x.max,
    minY: y.min,
    maxY: y.max,
    canPanX: x.canPan,
    canPanY: y.canPan,
    centeredX: x.centered,
    centeredY: y.centered,
  };
}

/** Clamp a pan offset so the frame never leaves the viewport (and stays centered on slack axes). */
export function clampPanOffset(offsetX, offsetY, scale, viewport) {
  const x = assertFinite(offsetX, 'offsetX');
  const y = assertFinite(offsetY, 'offsetY');
  const limits = computePanLimits(scale, viewport);
  return {
    offsetX: Math.min(limits.maxX, Math.max(limits.minX, x)),
    offsetY: Math.min(limits.maxY, Math.max(limits.minY, y)),
  };
}

/** Fit transform: whole frame visible and centered. */
export function computeFitTransform(viewport) {
  const vp = normalizeViewport(viewport);
  const scale = computeFitScale(vp);
  const { offsetX, offsetY } = clampPanOffset(0, 0, scale, vp);
  return {
    scale,
    offsetX,
    offsetY,
    contentWidth: vp.sourceWidth * scale,
    contentHeight: vp.sourceHeight * scale,
  };
}

/** Content rectangle in viewport CSS px for a state. */
export function computeContentRect(state) {
  const normalized = normalizePreviewZoomPanState(state);
  return {
    x: normalized.offsetX,
    y: normalized.offsetY,
    width: normalized.sourceWidth * normalized.scale,
    height: normalized.sourceHeight * normalized.scale,
    right: normalized.offsetX + normalized.sourceWidth * normalized.scale,
    bottom: normalized.offsetY + normalized.sourceHeight * normalized.scale,
  };
}

/**
 * Zoom keeping a viewport anchor point fixed over the same source pixel.
 * Returns the new scale/offset after pan clamping (clamped=true when bounds changed it).
 */
export function computeAnchoredZoom(state, { anchorX, anchorY, scale, presetId } = {}) {
  const current = normalizePreviewZoomPanState(state);
  const vp = viewportOf(current);
  const ax = anchorX === undefined ? vp.viewportWidth / 2 : assertFinite(anchorX, 'anchorX');
  const ay = anchorY === undefined ? vp.viewportHeight / 2 : assertFinite(anchorY, 'anchorY');
  if (ax < -EPS || ax > vp.viewportWidth + EPS || ay < -EPS || ay > vp.viewportHeight + EPS) {
    throw new RangeError('anchor: must be inside viewport bounds');
  }
  let targetScale;
  if (presetId !== undefined) {
    targetScale = resolveZoomPreset(presetId, vp);
  } else if (scale !== undefined) {
    targetScale = clampZoomScale(scale, vp);
  } else {
    throw new TypeError('scale or presetId required');
  }
  const sourceX = (ax - current.offsetX) / current.scale;
  const sourceY = (ay - current.offsetY) / current.scale;
  const rawX = ax - sourceX * targetScale;
  const rawY = ay - sourceY * targetScale;
  const { offsetX, offsetY } = clampPanOffset(rawX, rawY, targetScale, vp);
  const clamped =
    Math.abs(offsetX - rawX) > EPS || Math.abs(offsetY - rawY) > EPS;
  return { scale: targetScale, offsetX, offsetY, clamped };
}

/** Cursor-anchored zoom (same as computeAnchoredZoom with cursor coordinates). */
export function computeCursorAnchoredZoom(state, { cursorX, cursorY, scale, presetId } = {}) {
  return computeAnchoredZoom(state, {
    anchorX: cursorX,
    anchorY: cursorY,
    scale,
    presetId,
  });
}

/** Viewport-center-anchored zoom. */
export function computeCenterAnchoredZoom(state, { scale, presetId } = {}) {
  const current = normalizePreviewZoomPanState(state);
  return computeAnchoredZoom(current, {
    anchorX: current.viewportWidth / 2,
    anchorY: current.viewportHeight / 2,
    scale,
    presetId,
  });
}

/** Create a preview zoom/pan state. Starts at fit unless an initial state is provided. */
export function createPreviewZoomPanState(input) {
  if (!isPlainObject(input)) {
    throw new TypeError('input: object required');
  }
  const vp = normalizeViewport(input, 'input');
  const fit = computeFitTransform(vp);
  let scale = fit.scale;
  let offsetX = fit.offsetX;
  let offsetY = fit.offsetY;
  if (input.initial !== undefined) {
    const initial = isPlainObject(input.initial) ? input.initial : {};
    if (initial.presetId !== undefined) {
      scale = resolveZoomPreset(initial.presetId, vp);
    } else if (initial.scale !== undefined) {
      scale = clampZoomScale(initial.scale, vp);
    }
    const panned = clampPanOffset(
      initial.offsetX === undefined ? 0 : initial.offsetX,
      initial.offsetY === undefined ? 0 : initial.offsetY,
      scale,
      vp,
    );
    offsetX = panned.offsetX;
    offsetY = panned.offsetY;
  }
  return normalizePreviewZoomPanState({
    version: PREVIEW_ZOOM_PAN_VERSION,
    scope: PREVIEW_ZOOM_PAN_SCOPE,
    affectsRenderOutput: false,
    ...vp,
    scale,
    offsetX,
    offsetY,
  });
}

/** Validate and normalize a state (clamps scale/pan, enforces preview-only flags). */
export function normalizePreviewZoomPanState(state) {
  if (!isPlainObject(state)) {
    throw new TypeError('state: object required');
  }
  const vp = normalizeViewport(state, 'state');
  const rawScale =
    state.scale === undefined ? computeFitScale(vp) : assertPositive(state.scale, 'state.scale');
  const scale = clampZoomScale(rawScale, vp);
  const rawX = state.offsetX === undefined ? 0 : assertFinite(state.offsetX, 'state.offsetX');
  const rawY = state.offsetY === undefined ? 0 : assertFinite(state.offsetY, 'state.offsetY');
  const { offsetX, offsetY } = clampPanOffset(rawX, rawY, scale, vp);
  const presetId = findNearestZoomPresetId(scale, vp);
  return {
    version: PREVIEW_ZOOM_PAN_VERSION,
    scope: PREVIEW_ZOOM_PAN_SCOPE,
    affectsRenderOutput: false,
    ...vp,
    scale,
    offsetX,
    offsetY,
    presetId,
  };
}

/** Apply a preset ('fit' | '50' | '100' | '200' | '400') optionally anchored at a cursor. */
export function applyPreviewZoomPreset(state, presetId, anchor) {
  const current = normalizePreviewZoomPanState(state);
  const result = anchor
    ? computeAnchoredZoom(current, {
        anchorX: anchor.anchorX ?? anchor.cursorX,
        anchorY: anchor.anchorY ?? anchor.cursorY,
        presetId,
      })
    : computeCenterAnchoredZoom(current, { presetId });
  return normalizePreviewZoomPanState({ ...current, scale: result.scale, ...panOf(result) });
}

function panOf(result) {
  return { offsetX: result.offsetX, offsetY: result.offsetY };
}

/** Step zoom in/out through the ordered presets [fit, 50, 100, 200, 400]. */
export function stepPreviewZoom(state, direction, anchor) {
  if (direction !== 'in' && direction !== 'out') {
    throw new RangeError('direction: "in" or "out" required');
  }
  const current = normalizePreviewZoomPanState(state);
  const vp = viewportOf(current);
  const fitScale = computeFitScale(vp);
  const ladder = PREVIEW_ZOOM_PRESETS.map((preset) =>
    preset.scale === null ? fitScale : clampZoomScale(preset.scale, vp),
  ).filter((value, index, arr) => index === 0 || value > arr[index - 1] + EPS);
  let nextScale = current.scale;
  if (direction === 'in') {
    const higher = ladder.find((value) => value > current.scale + EPS);
    if (higher !== undefined) nextScale = higher;
  } else {
    for (let i = ladder.length - 1; i >= 0; i -= 1) {
      if (ladder[i] < current.scale - EPS) {
        nextScale = ladder[i];
        break;
      }
    }
  }
  const result = anchor
    ? computeAnchoredZoom(current, {
        anchorX: anchor.anchorX ?? anchor.cursorX,
        anchorY: anchor.anchorY ?? anchor.cursorY,
        scale: nextScale,
      })
    : computeCenterAnchoredZoom(current, { scale: nextScale });
  return normalizePreviewZoomPanState({ ...current, scale: result.scale, ...panOf(result) });
}

/** Set an absolute zoom scale, optionally keeping a cursor anchor fixed. */
export function setPreviewZoomScale(state, scale, anchor) {
  const current = normalizePreviewZoomPanState(state);
  const result = anchor
    ? computeAnchoredZoom(current, {
        anchorX: anchor.anchorX ?? anchor.cursorX,
        anchorY: anchor.anchorY ?? anchor.cursorY,
        scale,
      })
    : computeCenterAnchoredZoom(current, { scale });
  return normalizePreviewZoomPanState({ ...current, scale: result.scale, ...panOf(result) });
}

/** Drag-pan by a delta (CSS px). Clamped so the frame never leaves the viewport. */
export function panPreviewBy(state, delta) {
  if (!isPlainObject(delta)) {
    throw new TypeError('delta: object required');
  }
  const current = normalizePreviewZoomPanState(state);
  const dx = delta.dx === undefined ? 0 : assertFinite(delta.dx, 'delta.dx');
  const dy = delta.dy === undefined ? 0 : assertFinite(delta.dy, 'delta.dy');
  return normalizePreviewZoomPanState({
    ...current,
    offsetX: current.offsetX + dx,
    offsetY: current.offsetY + dy,
  });
}

/** Set an absolute pan offset (clamped). */
export function panPreviewTo(state, offset) {
  if (!isPlainObject(offset)) {
    throw new TypeError('offset: object required');
  }
  const current = normalizePreviewZoomPanState(state);
  const offsetX = offset.offsetX === undefined ? current.offsetX : offset.offsetX;
  const offsetY = offset.offsetY === undefined ? current.offsetY : offset.offsetY;
  return normalizePreviewZoomPanState({ ...current, offsetX, offsetY });
}

/** Reset to fit (whole frame visible, centered). */
export function resetPreviewZoomFit(state) {
  const current = normalizePreviewZoomPanState(state);
  const fit = computeFitTransform(viewportOf(current));
  return normalizePreviewZoomPanState({
    ...current,
    scale: fit.scale,
    offsetX: fit.offsetX,
    offsetY: fit.offsetY,
  });
}

/** True when the state is at fit scale and centered. */
export function isFitPreviewZoom(state) {
  const current = normalizePreviewZoomPanState(state);
  const fit = computeFitTransform(viewportOf(current));
  return (
    Math.abs(current.scale - fit.scale) <= EPS &&
    Math.abs(current.offsetX - fit.offsetX) <= EPS &&
    Math.abs(current.offsetY - fit.offsetY) <= EPS
  );
}

/** Small icon/badge display model for the preview zoom indicator. */
export function getPreviewZoomDisplay(state) {
  const current = normalizePreviewZoomPanState(state);
  const vp = viewportOf(current);
  const fitScale = computeFitScale(vp);
  const isFit = isFitPreviewZoom(current);
  const percent = Math.round((current.scale / fitScale) * 100);
  let presetId = CUSTOM_PRESET_ID;
  if (isFit) {
    presetId = PREVIEW_ZOOM_FIT_PRESET_ID;
  } else {
    for (const preset of PREVIEW_ZOOM_PRESETS) {
      if (preset.scale === null) continue;
      if (Math.abs(current.scale - clampZoomScale(preset.scale, vp)) <= EPS) {
        presetId = preset.id;
        break;
      }
    }
  }
  const label = isFit
    ? '맞춤'
    : presetId === CUSTOM_PRESET_ID
      ? `${Math.round(current.scale * 100)}%`
      : `${presetId}%`;
  return {
    icon: isFit ? 'fit' : 'zoom',
    label,
    presetId,
    scale: current.scale,
    percentOfSource: Math.round(current.scale * 100),
    percentOfFit: percent,
    isFit,
  };
}

/** Render output separation: preview zoom/pan never changes render coordinates. */
export function getPreviewZoomRenderSeparation(state) {
  const current = normalizePreviewZoomPanState(state);
  return {
    scope: PREVIEW_ZOOM_PAN_SCOPE,
    affectsRenderOutput: false,
    renderTransform: { scale: 1, offsetX: 0, offsetY: 0 },
    previewTransform: {
      scale: current.scale,
      offsetX: current.offsetX,
      offsetY: current.offsetY,
    },
  };
}

/** AI/API command execution. On failure the original state reference is preserved. */
export function executePreviewZoomPanCommand(state, command) {
  const block = (reason, message) => ({
    ok: false,
    status: 'blocked',
    blocked: reason,
    message,
    state,
    result: null,
  });
  let current;
  try {
    current = normalizePreviewZoomPanState(state);
  } catch (error) {
    return block(PREVIEW_ZOOM_BLOCK_REASONS.INVALID_STATE, error.message);
  }
  if (!isPlainObject(command)) {
    return block(PREVIEW_ZOOM_BLOCK_REASONS.INVALID_COMMAND, 'command: object required');
  }
  if (typeof command.type !== 'string' || command.type.length === 0) {
    return block(PREVIEW_ZOOM_BLOCK_REASONS.INVALID_COMMAND, 'command.type: string required');
  }
  try {
    let next;
    switch (command.type) {
      case 'setPreset':
        next = applyPreviewZoomPreset(current, command.presetId, command.anchor);
        break;
      case 'zoomIn':
        next = stepPreviewZoom(current, 'in', command.anchor);
        break;
      case 'zoomOut':
        next = stepPreviewZoom(current, 'out', command.anchor);
        break;
      case 'zoomTo': {
        const scale =
          command.scale !== undefined
            ? command.scale
            : command.percent !== undefined
              ? assertPositive(command.percent, 'command.percent') / 100
              : undefined;
        if (scale === undefined) {
          throw new TypeError('command.scale or command.percent required');
        }
        next = setPreviewZoomScale(current, scale, command.anchor);
        break;
      }
      case 'panBy':
        next = panPreviewBy(current, { dx: command.dx, dy: command.dy });
        break;
      case 'panTo':
        next = panPreviewTo(current, { offsetX: command.offsetX, offsetY: command.offsetY });
        break;
      case 'fit':
      case 'resetFit':
        next = resetPreviewZoomFit(current);
        break;
      default:
        return block(
          PREVIEW_ZOOM_BLOCK_REASONS.UNKNOWN_COMMAND,
          `unknown command type "${command.type}"`,
        );
    }
    return { ok: true, status: 'applied', blocked: null, message: null, state: next, result: null };
  } catch (error) {
    return block(PREVIEW_ZOOM_BLOCK_REASONS.INVALID_INPUT, error.message);
  }
}

/** AI/API recipe runner: runs steps in order and stops at the first blocked step. */
export function runPreviewZoomPanRecipe(state, recipe) {
  const steps = Array.isArray(recipe) ? recipe : isPlainObject(recipe) ? recipe.steps : null;
  if (!Array.isArray(steps)) {
    return {
      ok: false,
      status: 'blocked',
      blocked: PREVIEW_ZOOM_BLOCK_REASONS.INVALID_RECIPE,
      state,
      results: [],
      failedStepIndex: -1,
    };
  }
  let current = state;
  const results = [];
  for (let i = 0; i < steps.length; i += 1) {
    const outcome = executePreviewZoomPanCommand(current, steps[i]);
    results.push(outcome);
    if (!outcome.ok) {
      return {
        ok: false,
        status: 'blocked',
        blocked: outcome.blocked,
        state: current,
        results,
        failedStepIndex: i,
      };
    }
    current = outcome.state;
  }
  return {
    ok: true,
    status: 'applied',
    blocked: null,
    state: current,
    results,
    failedStepIndex: -1,
  };
}

/** Serialize state to a JSON string (normalized). */
export function serializePreviewZoomPanState(state) {
  return JSON.stringify(normalizePreviewZoomPanState(state));
}

/** Deserialize state from JSON string or object. Returns null on corrupt input. */
export function deserializePreviewZoomPanState(input) {
  try {
    const parsed = typeof input === 'string' ? JSON.parse(input) : input;
    if (!isPlainObject(parsed)) return null;
    const normalized = normalizePreviewZoomPanState(parsed);
    if (parsed.sourceWidth !== undefined && normalized.sourceWidth !== parsed.sourceWidth) {
      return null;
    }
    return normalized;
  } catch {
    return null;
  }
}
