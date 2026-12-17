/**
 * monta-cut mask edit UI pure module (DOM independent).
 *
 * All geometry is expressed in normalized frame coordinates (0..1), so the
 * same API can be driven by a canvas UI, a server API, or an AI edit recipe.
 */

export const MASK_KINDS = Object.freeze(['rect', 'ellipse', 'freehand']);
export const HANDLE_NAMES = Object.freeze(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']);
export const CORNER_HANDLES = Object.freeze(['nw', 'ne', 'se', 'sw']);
export const EDGE_HANDLES = Object.freeze(['n', 'e', 's', 'w']);
export const MIN_FREEHAND_POINTS = 3;
export const DEFAULT_MIN_SIZE = 0.02;
export const DEFAULT_FEATHER_MAX = 0.5;
export const DEFAULT_GAP_MS = 250;
export const DEFAULT_INACTIVE_DIM_FACTOR = 0.4;
export const DEFAULT_FRAME = Object.freeze({ width: 1920, height: 1080 });
export const EPSILON = 1e-9;

const COMMIT_EVENTS = Object.freeze({
  pointerup: 'pointer-up',
  pointercancel: 'pointer-cancel',
  dragend: 'pointer-up',
  blur: 'blur',
  'tool-change': 'tool-change',
  'selection-change': 'selection-change',
  escape: 'cancel',
});

export class MaskValidationError extends Error {
  constructor(errors = ['invalid mask']) {
    const list = Array.isArray(errors) ? errors : [String(errors)];
    super(list.join('; '));
    this.name = 'MaskValidationError';
    this.errors = list;
  }
}

export class DuplicateMaskIdError extends Error {
  constructor(id) {
    super(`mask id "${id}" already exists`);
    this.name = 'DuplicateMaskIdError';
    this.id = id;
  }
}

export class MaskNotFoundError extends Error {
  constructor(id) {
    super(`mask "${id}" not found`);
    this.name = 'MaskNotFoundError';
    this.id = id;
  }
}

// ---------------------------------------------------------------------------
// Basic math / normalization / validation
// ---------------------------------------------------------------------------

export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function clamp01(value) {
  return clamp(value, 0, 1);
}

function isFinitePoint(point) {
  return Boolean(point) && typeof point === 'object' && Number.isFinite(point.x) && Number.isFinite(point.y);
}

/**
 * Clamp a point into normalized frame coordinates.
 */
export function normalizePoint(point, { clampToFrame = true } = {}) {
  if (!isFinitePoint(point)) {
    throw new MaskValidationError(['point must have finite x and y']);
  }
  return {
    x: clampToFrame ? clamp01(point.x) : point.x,
    y: clampToFrame ? clamp01(point.y) : point.y,
  };
}

/**
 * Normalize a rect so width/height are positive regardless of drag direction.
 */
export function normalizeRect(rect) {
  if (!rect || typeof rect !== 'object') {
    throw new MaskValidationError(['rect must be an object']);
  }
  const { x, y, width, height } = rect;
  if (![x, y, width, height].every(Number.isFinite)) {
    throw new MaskValidationError(['rect coordinates must be finite numbers']);
  }
  const left = Math.min(x, x + width);
  const top = Math.min(y, y + height);
  return {
    x: left,
    y: top,
    width: Math.abs(width),
    height: Math.abs(height),
  };
}

/**
 * Normalize and validate a mask. Missing optional fields get defaults.
 * Points are clamped into 0..1; rect coordinates are normalized (sorted)
 * but not clamped so out-of-frame masks can still be represented.
 */
export function normalizeMask(input) {
  if (!input || typeof input !== 'object') {
    throw new MaskValidationError(['mask must be an object']);
  }
  const errors = [];
  if (typeof input.id !== 'string' || input.id.trim() === '') {
    errors.push('id must be a non-empty string');
  }
  if (!MASK_KINDS.includes(input.kind)) {
    errors.push(`kind must be one of: ${MASK_KINDS.join(', ')}`);
  }
  const feather = input.feather ?? 0;
  if (!Number.isFinite(feather) || feather < 0 || feather > 1) {
    errors.push('feather must be a finite number between 0 and 1');
  }
  const opacity = input.opacity ?? 1;
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
    errors.push('opacity must be a finite number between 0 and 1');
  }
  const active = input.active ?? true;
  if (typeof active !== 'boolean') {
    errors.push('active must be a boolean');
  }
  const inverted = input.inverted ?? false;
  if (typeof inverted !== 'boolean') {
    errors.push('inverted must be a boolean');
  }

  let rect;
  let points;
  if (input.kind === 'rect' || input.kind === 'ellipse') {
    if (!input.rect || typeof input.rect !== 'object') {
      errors.push('rect is required for rect/ellipse masks');
    } else if (![input.rect.x, input.rect.y, input.rect.width, input.rect.height].every(Number.isFinite)) {
      errors.push('rect coordinates must be finite numbers');
    } else {
      rect = normalizeRect(input.rect);
      if (!(rect.width > 0) || !(rect.height > 0)) {
        errors.push('rect width and height must be greater than 0');
      }
    }
  } else if (input.kind === 'freehand') {
    if (input.points !== undefined && !Array.isArray(input.points)) {
      errors.push('points must be an array');
    } else {
      const rawPoints = input.points ?? [];
      const out = [];
      rawPoints.forEach((point, index) => {
        if (!isFinitePoint(point)) {
          errors.push(`points[${index}] must have finite x and y`);
        } else {
          out.push(normalizePoint(point));
        }
      });
      points = out;
    }
  }

  if (errors.length > 0) {
    throw new MaskValidationError(errors);
  }

  const mask = {
    id: input.id,
    kind: input.kind,
    active,
    inverted,
    feather,
    opacity,
  };
  if (mask.kind === 'freehand') {
    mask.points = points;
  } else {
    mask.rect = rect;
  }
  return mask;
}

export function createMask(input) {
  return normalizeMask(input);
}

/**
 * Validate a mask. With allowOutOfFrame=false (default), coordinates must be
 * inside the normalized frame 0..1.
 */
export function validateMask(mask, { allowOutOfFrame = false, epsilon = EPSILON } = {}) {
  try {
    normalizeMask(mask);
  } catch (error) {
    if (error instanceof MaskValidationError) {
      return { valid: false, errors: error.errors };
    }
    throw error;
  }
  const errors = [];
  if (!allowOutOfFrame) {
    if (mask.kind === 'freehand') {
      (mask.points ?? []).forEach((point, index) => {
        if (point.x < -epsilon || point.x > 1 + epsilon || point.y < -epsilon || point.y > 1 + epsilon) {
          errors.push(`points[${index}] is outside frame bounds`);
        }
      });
    } else {
      const r = normalizeRect(mask.rect);
      if (r.x < -epsilon || r.y < -epsilon || r.x + r.width > 1 + epsilon || r.y + r.height > 1 + epsilon) {
        errors.push('rect is outside frame bounds');
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------
// Editor state and mask collection operations
// ---------------------------------------------------------------------------

function normalizeFrame(frame) {
  const candidate = frame ?? DEFAULT_FRAME;
  const { width, height } = candidate;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new MaskValidationError(['frame width and height must be positive numbers']);
  }
  return { width, height };
}

export function createEditorState({ masks = [], selectedMaskId = null, frame = DEFAULT_FRAME } = {}) {
  const normalizedMasks = [];
  const seen = new Set();
  for (const mask of masks) {
    const normalized = normalizeMask(mask);
    if (seen.has(normalized.id)) {
      throw new DuplicateMaskIdError(normalized.id);
    }
    seen.add(normalized.id);
    normalizedMasks.push(normalized);
  }
  if (selectedMaskId !== null && !seen.has(selectedMaskId)) {
    throw new MaskValidationError([`selectedMaskId "${selectedMaskId}" does not exist`]);
  }
  return {
    frame: normalizeFrame(frame),
    masks: normalizedMasks,
    selectedMaskId,
  };
}

export function hasMaskId(editor, id) {
  return editor.masks.some((mask) => mask.id === id);
}

export function createUniqueMaskId(editor, base = 'mask') {
  const root = typeof base === 'string' && base.trim() !== '' ? base.trim() : 'mask';
  if (!hasMaskId(editor, root)) return root;
  let suffix = 2;
  while (hasMaskId(editor, `${root}-${suffix}`)) suffix += 1;
  return `${root}-${suffix}`;
}

function requireMask(editor, maskId) {
  const mask = editor.masks.find((item) => item.id === maskId);
  if (!mask) throw new MaskNotFoundError(maskId);
  return mask;
}

function replaceMask(editor, updated) {
  return {
    ...editor,
    masks: editor.masks.map((mask) => (mask.id === updated.id ? updated : mask)),
  };
}

export function addMask(editor, input) {
  const mask = normalizeMask(input);
  if (hasMaskId(editor, mask.id)) {
    throw new DuplicateMaskIdError(mask.id);
  }
  return {
    ...editor,
    masks: [...editor.masks, mask],
    selectedMaskId: editor.selectedMaskId ?? mask.id,
  };
}

export function removeMask(editor, maskId) {
  requireMask(editor, maskId);
  const masks = editor.masks.filter((mask) => mask.id !== maskId);
  let selectedMaskId = editor.selectedMaskId;
  if (selectedMaskId === maskId) {
    selectedMaskId = masks.length > 0 ? masks[0].id : null;
  }
  return { ...editor, masks, selectedMaskId };
}

export function updateMask(editor, maskId, patch) {
  const current = requireMask(editor, maskId);
  if (patch && patch.id !== undefined && patch.id !== maskId) {
    throw new MaskValidationError(['patch cannot change mask id']);
  }
  const updated = normalizeMask({ ...current, ...patch, id: maskId });
  return replaceMask(editor, updated);
}

export function selectMask(editor, maskId) {
  if (maskId === null) return { ...editor, selectedMaskId: null };
  requireMask(editor, maskId);
  return { ...editor, selectedMaskId: maskId };
}

// ---------------------------------------------------------------------------
// Freehand point operations
// ---------------------------------------------------------------------------

function assertFreehand(mask) {
  if (mask.kind !== 'freehand') {
    throw new MaskValidationError(['point operations require a freehand mask']);
  }
}

function assertPointIndex(mask, pointIndex, { allowEnd = false } = {}) {
  const max = allowEnd ? mask.points.length : mask.points.length - 1;
  if (!Number.isInteger(pointIndex) || pointIndex < 0 || pointIndex > max) {
    throw new RangeError(`point index ${pointIndex} out of range`);
  }
}

export function addMaskPoint(mask, point, index) {
  const current = normalizeMask(mask);
  assertFreehand(current);
  const normalizedPoint = normalizePoint(point);
  const at = index === undefined ? current.points.length : index;
  assertPointIndex(current, at, { allowEnd: true });
  const points = [...current.points.slice(0, at), normalizedPoint, ...current.points.slice(at)];
  return { ...current, points };
}

export function moveMaskPoint(mask, pointIndex, point) {
  const current = normalizeMask(mask);
  assertFreehand(current);
  assertPointIndex(current, pointIndex);
  const normalizedPoint = normalizePoint(point);
  const points = current.points.map((existing, index) => (index === pointIndex ? normalizedPoint : existing));
  return { ...current, points };
}

export function removeMaskPoint(mask, pointIndex) {
  const current = normalizeMask(mask);
  assertFreehand(current);
  assertPointIndex(current, pointIndex);
  const removed = current.points[pointIndex];
  const points = current.points.filter((_, index) => index !== pointIndex);
  return { mask: { ...current, points }, removed };
}

export function addPoint(editor, maskId, point, { index } = {}) {
  const mask = requireMask(editor, maskId);
  const updated = addMaskPoint(mask, point, index);
  const pointIndex = index === undefined ? mask.points.length : index;
  return {
    state: replaceMask(editor, updated),
    mask: updated,
    edit: {
      type: 'add-point',
      maskId,
      pointIndex,
      point: normalizePoint(point),
    },
  };
}

export function movePoint(editor, maskId, pointIndex, point) {
  const mask = requireMask(editor, maskId);
  const updated = moveMaskPoint(mask, pointIndex, point);
  return {
    state: replaceMask(editor, updated),
    mask: updated,
    edit: {
      type: 'move-point',
      maskId,
      pointIndex,
      point: normalizePoint(point),
    },
  };
}

export function deletePoint(editor, maskId, pointIndex) {
  const mask = requireMask(editor, maskId);
  const { mask: updated, removed } = removeMaskPoint(mask, pointIndex);
  return {
    state: replaceMask(editor, updated),
    mask: updated,
    edit: {
      type: 'delete-point',
      maskId,
      pointIndex,
      removed,
    },
  };
}

// ---------------------------------------------------------------------------
// Handles and drag geometry
// ---------------------------------------------------------------------------

export function getRectEdges(rect) {
  const r = normalizeRect(rect);
  return {
    left: r.x,
    top: r.y,
    right: r.x + r.width,
    bottom: r.y + r.height,
    width: r.width,
    height: r.height,
  };
}

export function getFrameOverflow(rect, epsilon = EPSILON) {
  const r = normalizeRect(rect);
  const left = Math.max(0, -r.x);
  const top = Math.max(0, -r.y);
  const right = Math.max(0, r.x + r.width - 1);
  const bottom = Math.max(0, r.y + r.height - 1);
  const any = left > epsilon || top > epsilon || right > epsilon || bottom > epsilon;
  return { left, top, right, bottom, any };
}

export function isRectOutOfFrame(rect, epsilon = EPSILON) {
  return getFrameOverflow(rect, epsilon).any;
}

export function isOutOfFrameAllowed(options = {}) {
  return Boolean(options.allowOutOfFrame);
}

/**
 * Compute the new rect when dragging a boundary handle.
 *
 * @param {object} input
 * @param {{x:number,y:number,width:number,height:number}} input.rect starting rect
 * @param {string} input.handle one of HANDLE_NAMES
 * @param {{x:number,y:number}} input.pointer normalized pointer position
 * @param {boolean} [input.aspectLocked=false]
 * @param {boolean} [input.fromCenter=false] scale around the rect center
 * @param {number} [input.minSize=DEFAULT_MIN_SIZE] normalized minimum side
 * @param {boolean} [input.allowOutOfFrame=false]
 * @param {number} [input.aspectRatio] explicit ratio (width/height)
 */
export function computeHandleDrag({
  rect,
  handle,
  pointer,
  aspectLocked = false,
  fromCenter = false,
  minSize = DEFAULT_MIN_SIZE,
  allowOutOfFrame = false,
  aspectRatio,
} = {}) {
  const base = normalizeRect(rect);
  if (!HANDLE_NAMES.includes(handle)) {
    throw new MaskValidationError([`handle must be one of: ${HANDLE_NAMES.join(', ')}`]);
  }
  if (!isFinitePoint(pointer)) {
    throw new MaskValidationError(['pointer must have finite x and y']);
  }
  if (!Number.isFinite(minSize) || minSize < 0 || minSize > 1) {
    throw new MaskValidationError(['minSize must be a finite number between 0 and 1']);
  }
  if (!(base.width > 0) || !(base.height > 0)) {
    throw new MaskValidationError(['rect width and height must be greater than 0']);
  }

  const ratio = aspectLocked ? (aspectRatio ?? base.width / base.height) : null;
  if (aspectLocked && (!Number.isFinite(ratio) || ratio <= 0)) {
    throw new MaskValidationError(['aspectRatio must be a positive finite number']);
  }

  const movesW = handle.includes('w');
  const movesE = handle.includes('e');
  const movesN = handle.includes('n');
  const movesS = handle.includes('s');
  const isCorner = (movesW || movesE) && (movesN || movesS);

  const l = base.x;
  const r = base.x + base.width;
  const t = base.y;
  const b = base.y + base.height;
  const cx = l + base.width / 2;
  const cy = t + base.height / 2;

  const px = allowOutOfFrame ? pointer.x : clamp01(pointer.x);
  const py = allowOutOfFrame ? pointer.y : clamp01(pointer.y);
  const pointerClamped = px !== pointer.x || py !== pointer.y;

  let width;
  let height;
  let anchorX = null;
  let anchorY = null;

  if (isCorner) {
    if (fromCenter) {
      width = Math.abs(px - cx) * 2;
      height = Math.abs(py - cy) * 2;
    } else {
      anchorX = movesE ? l : r;
      anchorY = movesS ? t : b;
      width = Math.abs(px - anchorX);
      height = Math.abs(py - anchorY);
    }
  } else if (movesE || movesW) {
    if (fromCenter) {
      width = Math.abs(px - cx) * 2;
    } else {
      anchorX = movesE ? l : r;
      width = Math.abs(px - anchorX);
    }
    height = base.height;
  } else {
    if (fromCenter) {
      height = Math.abs(py - cy) * 2;
    } else {
      anchorY = movesS ? t : b;
      height = Math.abs(py - anchorY);
    }
    width = base.width;
  }

  let sizeClamped = false;
  let centerClamped = false;

  // Degenerate drag (pointer exactly on anchor): start from min size.
  if (!(width > 0) && !(height > 0)) {
    if (aspectLocked) {
      width = Math.max(minSize, minSize * ratio);
      height = width / ratio;
    } else {
      width = minSize;
      height = minSize;
    }
    sizeClamped = true;
  }

  // Scale around center cannot leave the frame symmetrically when overflow
  // is disallowed, so cap half extents by distance to the frame edge.
  if (fromCenter && !allowOutOfFrame) {
    const maxHalfX = Math.min(cx, 1 - cx);
    const maxHalfY = Math.min(cy, 1 - cy);
    if (isCorner) {
      if (width > maxHalfX * 2) {
        width = maxHalfX * 2;
        centerClamped = true;
      }
      if (height > maxHalfY * 2) {
        height = maxHalfY * 2;
        centerClamped = true;
      }
    } else if (movesE || movesW) {
      if (width > maxHalfX * 2) {
        width = maxHalfX * 2;
        centerClamped = true;
      }
    } else if (height > maxHalfY * 2) {
      height = maxHalfY * 2;
      centerClamped = true;
    }
    if (!(width > 0)) width = minSize;
    if (!(height > 0)) height = minSize;
  }

  // Aspect lock: scale the other dimension.
  if (aspectLocked) {
    if (isCorner) {
      if (width / height > ratio) {
        height = width / ratio;
      } else {
        width = height * ratio;
      }
    } else if (movesE || movesW) {
      height = width / ratio;
    } else {
      width = height * ratio;
    }
  }

  // Minimum size clamp (keeps aspect ratio when locked).
  if (aspectLocked) {
    let scale = 1;
    if (width < minSize) scale = Math.max(scale, minSize / width);
    if (height < minSize) scale = Math.max(scale, minSize / height);
    if (scale > 1) {
      width *= scale;
      height *= scale;
      sizeClamped = true;
    }
  } else {
    if (width < minSize) {
      width = minSize;
      sizeClamped = true;
    }
    if (height < minSize) {
      height = minSize;
      sizeClamped = true;
    }
  }

  // Position from anchors / center.
  let x;
  let y;
  if (isCorner && !fromCenter) {
    x = movesE ? anchorX : anchorX - width;
    y = movesS ? anchorY : anchorY - height;
  } else if (isCorner && fromCenter) {
    x = cx - width / 2;
    y = cy - height / 2;
  } else if (movesE || movesW) {
    if (fromCenter) {
      x = cx - width / 2;
    } else {
      x = movesE ? anchorX : anchorX - width;
    }
    y = cy - height / 2;
  } else {
    if (fromCenter) {
      y = cy - height / 2;
    } else {
      y = movesS ? anchorY : anchorY - height;
    }
    x = cx - width / 2;
  }

  const raw = { x, y, width, height };

  // Frame clamp when overflow is not allowed.
  if (!allowOutOfFrame) {
    if (aspectLocked && (width > 1 || height > 1)) {
      const scale = Math.min(1 / width, 1 / height);
      width *= scale;
      height *= scale;
    }
    width = Math.min(width, 1);
    height = Math.min(height, 1);
    x = clamp(x, 0, 1 - width);
    y = clamp(y, 0, 1 - height);
  }

  const normalized = normalizeRect({ x, y, width, height });
  const overflow = getFrameOverflow(normalized);
  const clampedToFrame = !allowOutOfFrame && (
    pointerClamped ||
    centerClamped ||
    Math.abs(normalized.x - raw.x) > EPSILON ||
    Math.abs(normalized.y - raw.y) > EPSILON ||
    Math.abs(normalized.width - raw.width) > EPSILON ||
    Math.abs(normalized.height - raw.height) > EPSILON
  );

  return {
    rect: normalized,
    handle,
    outOfFrame: overflow.any,
    overflow,
    clampedToFrame,
    sizeClamped,
    aspectRatio: ratio,
    allowOutOfFrame: Boolean(allowOutOfFrame),
  };
}

export function getBoundaryHandles(rect) {
  const r = normalizeRect(rect);
  const l = r.x;
  const t = r.y;
  const right = r.x + r.width;
  const bottom = r.y + r.height;
  const mx = r.x + r.width / 2;
  const my = r.y + r.height / 2;
  return [
    { name: 'nw', x: l, y: t, kind: 'corner' },
    { name: 'n', x: mx, y: t, kind: 'edge' },
    { name: 'ne', x: right, y: t, kind: 'corner' },
    { name: 'e', x: right, y: my, kind: 'edge' },
    { name: 'se', x: right, y: bottom, kind: 'corner' },
    { name: 's', x: mx, y: bottom, kind: 'edge' },
    { name: 'sw', x: l, y: bottom, kind: 'corner' },
    { name: 'w', x: l, y: my, kind: 'edge' },
  ];
}

export function hitTestHandle(rect, pointer, tolerance = 0.01) {
  if (!isFinitePoint(pointer)) {
    throw new MaskValidationError(['pointer must have finite x and y']);
  }
  let best = null;
  let bestDistance = Infinity;
  for (const handle of getBoundaryHandles(rect)) {
    const dx = handle.x - pointer.x;
    const dy = handle.y - pointer.y;
    const distance = Math.hypot(dx, dy);
    if (distance <= tolerance && distance < bestDistance) {
      best = handle.name;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * Apply a handle drag to an editor mask (rect/ellipse only).
 */
export function dragMaskHandle(editor, maskId, params = {}, options = {}) {
  const mask = requireMask(editor, maskId);
  if (mask.kind === 'freehand') {
    throw new MaskValidationError(['drag-handle requires a rect or ellipse mask']);
  }
  const drag = computeHandleDrag({
    ...options,
    ...params,
    rect: mask.rect,
  });
  const updated = normalizeMask({ ...mask, rect: drag.rect });
  return {
    state: replaceMask(editor, updated),
    mask: updated,
    drag,
    edit: {
      type: 'drag-handle',
      maskId,
      handle: params.handle,
      rect: drag.rect,
      aspectLocked: Boolean(params.aspectLocked ?? options.aspectLocked),
      fromCenter: Boolean(params.fromCenter ?? options.fromCenter),
      allowOutOfFrame: Boolean(params.allowOutOfFrame ?? options.allowOutOfFrame),
    },
  };
}

// ---------------------------------------------------------------------------
// Display state
// ---------------------------------------------------------------------------

export function computeFeatherBoundary(mask, { frame = DEFAULT_FRAME, maxFeather = DEFAULT_FEATHER_MAX } = {}) {
  const normalizedFrame = normalizeFrame(frame);
  const minDimension = Math.min(normalizedFrame.width, normalizedFrame.height);
  const normalizedWidth = clamp(mask.feather ?? 0, 0, 1);
  const visible = normalizedWidth > 0;
  return {
    visible,
    normalizedWidth,
    pixelWidth: normalizedWidth * minDimension,
    minDimensionPx: minDimension,
    maxNormalized: maxFeather,
    capped: normalizedWidth > maxFeather,
  };
}

export function getPointHandles(mask, { radiusPx = 6, minPoints = MIN_FREEHAND_POINTS } = {}) {
  if (mask.kind !== 'freehand') return [];
  const points = mask.points ?? [];
  return points.map((point, index) => ({
    index,
    x: point.x,
    y: point.y,
    kind: 'point',
    radiusPx,
    removable: points.length > minPoints,
  }));
}

export function getMaskDisplay(
  mask,
  {
    selected = false,
    frame = DEFAULT_FRAME,
    inactiveDimFactor = DEFAULT_INACTIVE_DIM_FACTOR,
    handleRadiusPx = 6,
    minPoints = MIN_FREEHAND_POINTS,
  } = {},
) {
  const active = mask.active ?? true;
  const opacity = mask.opacity ?? 1;
  const dimmed = !active && !selected;
  const emphasis = selected ? 'selected' : dimmed ? 'dimmed' : 'normal';
  const effectiveOpacity = opacity * (dimmed ? inactiveDimFactor : 1);
  const featherBoundary = computeFeatherBoundary(mask, { frame });

  let handles = [];
  if (selected) {
    if (mask.kind === 'freehand') {
      handles = getPointHandles(mask, { radiusPx: handleRadiusPx, minPoints });
    } else {
      handles = getBoundaryHandles(mask.rect).map((handle) => ({
        ...handle,
        radiusPx: handleRadiusPx,
      }));
    }
  }

  return {
    id: mask.id,
    kind: mask.kind,
    selected,
    active,
    inverted: Boolean(mask.inverted),
    dimmed,
    emphasis,
    opacity,
    effectiveOpacity,
    featherBoundary,
    handles,
    outline: selected
      ? { visible: true, widthPx: 2, colorRole: 'selection' }
      : { visible: false, widthPx: 0, colorRole: null },
  };
}

export function getEmptyGuidance(editor) {
  if (!editor.masks || editor.masks.length === 0) {
    return {
      code: 'no-masks',
      message: '마스크를 추가하세요',
      actionable: true,
      showAddMaskHint: true,
      showAddPointHint: false,
      pointCount: 0,
    };
  }
  const selected = editor.masks.find((mask) => mask.id === editor.selectedMaskId);
  if (!selected) {
    return {
      code: 'no-selection',
      message: '편집할 마스크를 선택하세요',
      actionable: true,
      showAddMaskHint: false,
      showAddPointHint: false,
      pointCount: 0,
    };
  }
  if (selected.kind === 'freehand') {
    const pointCount = selected.points.length;
    if (pointCount === 0) {
      return {
        code: 'empty-freehand',
        message: '캔버스를 클릭해 점을 추가하세요',
        actionable: true,
        showAddMaskHint: false,
        showAddPointHint: true,
        pointCount,
      };
    }
    if (pointCount < MIN_FREEHAND_POINTS) {
      return {
        code: 'incomplete-freehand',
        message: '자유형 마스크는 3개 이상의 점이 필요합니다',
        actionable: true,
        showAddMaskHint: false,
        showAddPointHint: true,
        pointCount,
      };
    }
  }
  return null;
}

export function getDisplayState(editor, options = {}) {
  const frame = normalizeFrame(options.frame ?? editor.frame);
  const emptyGuidance = getEmptyGuidance(editor);
  const masks = editor.masks.map((mask) =>
    getMaskDisplay(mask, {
      ...options,
      frame,
      selected: mask.id === editor.selectedMaskId,
    }),
  );
  return {
    frame,
    selectedId: editor.selectedMaskId,
    masks,
    selected: masks.find((mask) => mask.selected) ?? null,
    emptyGuidance,
    isEmpty: emptyGuidance !== null,
  };
}

// ---------------------------------------------------------------------------
// Undo coalescing
// ---------------------------------------------------------------------------

export function getEditKind(edit) {
  if (!edit || typeof edit !== 'object') return null;
  switch (edit.type) {
    case 'drag-handle':
    case 'move-mask':
      return 'boundary';
    case 'add-point':
    case 'move-point':
    case 'delete-point':
      return 'point';
    case 'add-mask':
    case 'remove-mask':
    case 'set-mask-property':
      return 'mask';
    case 'select-mask':
      return 'selection';
    default:
      return null;
  }
}

/**
 * Key used to merge consecutive drag edits into one history unit.
 * Discrete edits (add/delete point, property changes) return null.
 */
export function getCoalescingKey(edit) {
  if (!edit || typeof edit !== 'object') return null;
  if (edit.type === 'drag-handle') {
    if (typeof edit.maskId !== 'string' || typeof edit.handle !== 'string') return null;
    return `boundary:${edit.maskId}:${edit.handle}`;
  }
  if (edit.type === 'move-mask') {
    if (typeof edit.maskId !== 'string') return null;
    return `boundary:${edit.maskId}:move`;
  }
  if (edit.type === 'move-point') {
    if (typeof edit.maskId !== 'string' || !Number.isInteger(edit.pointIndex)) return null;
    return `point:${edit.maskId}:${edit.pointIndex}`;
  }
  return null;
}

export function shouldCoalesce(previousEdit, nextEdit, { now, lastAt, gapMs = DEFAULT_GAP_MS, explicitCommit = false } = {}) {
  if (explicitCommit) return false;
  const previousKey = getCoalescingKey(previousEdit);
  const nextKey = getCoalescingKey(nextEdit);
  if (previousKey === null || nextKey === null || previousKey !== nextKey) return false;
  if (now !== undefined && now !== null && lastAt !== undefined && lastAt !== null) {
    if (now - lastAt > gapMs) return false;
  }
  return true;
}

export function getCommitDecision(previousEdit, nextEdit, options = {}) {
  const key = getCoalescingKey(nextEdit);
  if (!previousEdit) {
    return { action: 'push', coalesce: false, commitPrevious: false, reason: 'new-unit', key };
  }
  if (options.explicitCommit) {
    return { action: 'push', coalesce: false, commitPrevious: true, reason: 'explicit-commit', key };
  }
  if (key === null) {
    return { action: 'push', coalesce: false, commitPrevious: true, reason: 'discrete-edit', key: null };
  }
  const previousKey = getCoalescingKey(previousEdit);
  if (previousKey !== key) {
    return { action: 'push', coalesce: false, commitPrevious: true, reason: 'key-changed', key };
  }
  const { now, lastAt, gapMs = DEFAULT_GAP_MS } = options;
  if (now !== undefined && now !== null && lastAt !== undefined && lastAt !== null && now - lastAt > gapMs) {
    return { action: 'push', coalesce: false, commitPrevious: true, reason: 'gap-timeout', key };
  }
  return { action: 'coalesce', coalesce: true, commitPrevious: false, reason: 'same-key', key };
}

export function resolveCommitTrigger(event, { explicit = false } = {}) {
  if (explicit) return { commit: true, reason: 'explicit' };
  if (typeof event === 'string' && Object.hasOwn(COMMIT_EVENTS, event)) {
    return { commit: true, reason: COMMIT_EVENTS[event] };
  }
  return { commit: false, reason: null };
}

export function createUndoState() {
  return {
    undoStack: [],
    active: null,
    redoStack: [],
    lastAt: null,
  };
}

function cloneEntry(entry, patch = {}) {
  return { ...entry, ...patch };
}

/**
 * Record an edit into the undo state. Consecutive drags with the same key
 * (inside gapMs) collapse into the active history unit.
 */
export function applyUndoEdit(state, edit, { now = null, gapMs = DEFAULT_GAP_MS, explicitCommit = false } = {}) {
  const previousEdit = state.active ? state.active.edit : null;
  const decision = getCommitDecision(previousEdit, edit, {
    now,
    lastAt: state.lastAt,
    gapMs,
    explicitCommit,
  });

  const undoStack = [...state.undoStack];
  let active = state.active;

  if (decision.coalesce && active) {
    active = cloneEntry(active, {
      edit,
      updatedAt: now ?? active.updatedAt,
      editCount: active.editCount + 1,
    });
    return { ...state, undoStack, active, redoStack: [], lastAt: now ?? state.lastAt };
  }

  if (decision.commitPrevious && active) {
    undoStack.push(cloneEntry(active, { committedAt: now, commitReason: decision.reason }));
    active = null;
  }

  const key = getCoalescingKey(edit);
  if (key !== null) {
    active = {
      edit,
      key,
      startedAt: now,
      updatedAt: now,
      editCount: 1,
      committedAt: null,
      commitReason: null,
    };
    return { ...state, undoStack, active, redoStack: [], lastAt: now ?? state.lastAt };
  }

  undoStack.push({
    edit,
    key: null,
    startedAt: now,
    updatedAt: now,
    editCount: 1,
    committedAt: now,
    commitReason: 'discrete',
  });
  return { ...state, undoStack, active: null, redoStack: [], lastAt: now ?? state.lastAt };
}

export function commitUndo(state, { reason = 'explicit', now = null } = {}) {
  if (!state.active) return state;
  return {
    ...state,
    undoStack: [
      ...state.undoStack,
      cloneEntry(state.active, { committedAt: now, commitReason: reason }),
    ],
    active: null,
    lastAt: state.lastAt,
  };
}

export function getUndoUnitCount(state) {
  return state.undoStack.length + (state.active ? 1 : 0);
}

export function getUndoUnits(state) {
  return state.active ? [...state.undoStack, state.active] : [...state.undoStack];
}

// ---------------------------------------------------------------------------
// Command / recipe adapter (API-friendly)
// ---------------------------------------------------------------------------

/**
 * Apply a serializable edit command to the editor state.
 * Returns { state, edit, ...extras } so the same recipe can drive UI, API, or AI.
 */
export function applyMaskCommand(editor, command, options = {}) {
  if (!command || typeof command !== 'object' || typeof command.type !== 'string') {
    throw new MaskValidationError(['command must be an object with a type']);
  }
  switch (command.type) {
    case 'add-mask': {
      const mask = normalizeMask(command.mask);
      const state = addMask(editor, mask);
      return { state, edit: { type: 'add-mask', maskId: mask.id, mask } };
    }
    case 'remove-mask': {
      requireMask(editor, command.maskId);
      const state = removeMask(editor, command.maskId);
      return { state, edit: { type: 'remove-mask', maskId: command.maskId } };
    }
    case 'select-mask': {
      const state = selectMask(editor, command.maskId ?? null);
      return { state, edit: { type: 'select-mask', maskId: state.selectedMaskId } };
    }
    case 'set-mask-property': {
      const allowed = ['active', 'inverted', 'feather', 'opacity'];
      if (!allowed.includes(command.property)) {
        throw new MaskValidationError([`property must be one of: ${allowed.join(', ')}`]);
      }
      const state = updateMask(editor, command.maskId, { [command.property]: command.value });
      const updated = requireMask(state, command.maskId);
      return {
        state,
        edit: {
          type: 'set-mask-property',
          maskId: command.maskId,
          property: command.property,
          value: updated[command.property],
        },
      };
    }
    case 'add-point': {
      return addPoint(editor, command.maskId, command.point, { index: command.index });
    }
    case 'move-point': {
      return movePoint(editor, command.maskId, command.pointIndex, command.point);
    }
    case 'delete-point': {
      return deletePoint(editor, command.maskId, command.pointIndex);
    }
    case 'drag-handle': {
      const params = {
        handle: command.handle,
        pointer: command.pointer,
        aspectLocked: command.aspectLocked ?? options.aspectLocked,
        fromCenter: command.fromCenter ?? options.fromCenter,
        minSize: command.minSize ?? options.minSize,
        allowOutOfFrame: command.allowOutOfFrame ?? options.allowOutOfFrame,
        aspectRatio: command.aspectRatio ?? options.aspectRatio,
      };
      const cleanParams = Object.fromEntries(
        Object.entries(params).filter(([, value]) => value !== undefined),
      );
      return dragMaskHandle(editor, command.maskId, cleanParams, options);
    }
    default:
      throw new MaskValidationError([`unknown command type "${command.type}"`]);
  }
}

/**
 * Run a list of commands sequentially (recipe style).
 */
export function runMaskRecipe(editor, commands, options = {}) {
  let state = editor;
  const edits = [];
  for (const command of commands) {
    const result = applyMaskCommand(state, command, options);
    state = result.state;
    edits.push(result.edit);
  }
  return { state, edits };
}
