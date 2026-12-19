/**
 * monta-crop-transform-ui — pure, DOM-free crop & transform UI model.
 *
 * All functions are pure (no mutation of inputs) and can be driven either by
 * direct API calls or by an action recipe (see `applyAction` / `runRecipe`),
 * so the same behavior is usable from a browser UI and from an AI agent.
 *
 * Coordinate conventions
 * ----------------------
 * - `canvas` is the original/source size in pixels: { width, height }.
 * - `transform.cx`, `transform.cy` are the frame CENTER normalized to the
 *   canvas: 0..1 on each axis.
 * - `transform.width`, `transform.height` are the frame size normalized to
 *   the canvas width/height respectively: 1 = full canvas on that axis.
 * - `transform.rotation` is clockwise degrees in pixel space, [-180, 180).
 * - `transform.anchor` is the scaling pivot in frame-local normalized
 *   coordinates (0..1, 0.5/0.5 = center). It is informational/for UI and is
 *   updated by handle drags to the fixed point of that drag.
 * - `aspect` is a PIXEL aspect ratio (pixel width / pixel height), e.g. 16/9.
 */

export const ASPECT_PRESETS = Object.freeze({
  '16:9': 16 / 9,
  '9:16': 9 / 16,
  '1:1': 1,
  '4:5': 4 / 5,
});

export const RESIZE_HANDLES = Object.freeze(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']);
export const HANDLE_IDS = Object.freeze([...RESIZE_HANDLES, 'rotate']);
export const ROTATION_SNAP_DEG = 15;

export const DEFAULT_LIMITS = Object.freeze({
  minSize: 0.05,
  maxSize: 1,
  contain: true,
  safeMargin: 0.05,
});

const HANDLE_DIRS = Object.freeze({
  nw: { x: -1, y: -1 },
  n: { x: 0, y: -1 },
  ne: { x: 1, y: -1 },
  e: { x: 1, y: 0 },
  se: { x: 1, y: 1 },
  s: { x: 0, y: 1 },
  sw: { x: -1, y: 1 },
  w: { x: -1, y: 0 },
});

const HANDLE_CURSORS = Object.freeze({
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  rotate: 'grab',
});

// ---------------------------------------------------------------------------
// Small math helpers
// ---------------------------------------------------------------------------

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function round(n, digits = 2) {
  const f = 10 ** digits;
  const r = Math.round(n * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

export const degToRad = (deg) => (deg * Math.PI) / 180;
export const radToDeg = (rad) => (rad * 180) / Math.PI;

/** Normalize an angle in degrees to [-180, 180). */
export function normalizeAngle(deg) {
  let a = deg % 360;
  if (a >= 180) a -= 360;
  if (a < -180) a += 360;
  return Object.is(a, -0) ? 0 : a;
}

function rotateVec(x, y, deg) {
  const r = degToRad(deg);
  const c = Math.cos(r);
  const s = Math.sin(r);
  return { x: x * c - y * s, y: x * s + y * c };
}

function cloneState(state) {
  return {
    canvas: { width: state.canvas.width, height: state.canvas.height },
    transform: {
      cx: state.transform.cx,
      cy: state.transform.cy,
      width: state.transform.width,
      height: state.transform.height,
      rotation: state.transform.rotation,
      anchor: {
        x: state.transform.anchor?.x ?? 0.5,
        y: state.transform.anchor?.y ?? 0.5,
      },
    },
    aspectLocked: Boolean(state.aspectLocked),
    aspect: state.aspect ?? null,
    cropAspect: state.cropAspect ?? null,
  };
}

// ---------------------------------------------------------------------------
// State creation & clamping
// ---------------------------------------------------------------------------

/**
 * Create a normalized transform state.
 * @param {object} [options]
 * @param {{width:number,height:number}} [options.canvas]
 * @param {Partial<{cx:number,cy:number,width:number,height:number,rotation:number}>} [options.transform]
 * @param {boolean} [options.aspectLocked]
 * @param {number|null} [options.aspect] pixel aspect ratio (w/h)
 * @param {string|null} [options.cropAspect]
 */
export function createInitialState(options = {}) {
  const canvas = {
    width: options.canvas?.width ?? 1920,
    height: options.canvas?.height ?? 1080,
  };
  if (!(canvas.width > 0) || !(canvas.height > 0)) {
    throw new RangeError('canvas width/height must be > 0');
  }
  const t = options.transform ?? {};
  const state = {
    canvas,
    transform: {
      cx: t.cx ?? 0.5,
      cy: t.cy ?? 0.5,
      width: t.width ?? 1,
      height: t.height ?? 1,
      rotation: normalizeAngle(t.rotation ?? 0),
      anchor: {
        x: t.anchor?.x ?? 0.5,
        y: t.anchor?.y ?? 0.5,
      },
    },
    aspectLocked: options.aspectLocked ?? false,
    aspect: options.aspect ?? null,
    cropAspect: options.cropAspect ?? null,
  };
  return clampTransform(state, options);
}

/**
 * Clamp a transform state to valid ranges.
 * - size in [minSize, maxSize]
 * - aspect ratio enforced when aspectLocked
 * - frame contained in canvas when contain=true (default)
 * - center always inside [0, 1]
 * @param {object} state
 * @param {object} [options] { minSize, maxSize, contain, limits }
 */
export function clampTransform(state, options = {}) {
  const limits = { ...DEFAULT_LIMITS, ...(options.limits ?? {}), ...options };
  const W = state.canvas.width;
  const H = state.canvas.height;
  const minSize = limits.minSize ?? DEFAULT_LIMITS.minSize;
  const maxSize = limits.maxSize ?? DEFAULT_LIMITS.maxSize;
  const contain = limits.contain ?? DEFAULT_LIMITS.contain;

  const next = cloneState(state);
  let w = clamp(next.transform.width, minSize, maxSize);
  let h = clamp(next.transform.height, minSize, maxSize);

  if (next.aspectLocked) {
    const aspect =
      next.aspect && next.aspect > 0
        ? next.aspect
        : (next.transform.width * W) / (next.transform.height * H);
    const r = (aspect * H) / W; // normalized width / height
    h = w / r;
    if (h > maxSize) {
      h = maxSize;
      w = h * r;
    }
    if (w > maxSize) {
      w = maxSize;
      h = w / r;
    }
    if (h < minSize) {
      h = minSize;
      w = h * r;
    }
    if (w < minSize) {
      w = minSize;
      h = w / r;
    }
    w = clamp(w, minSize, maxSize);
    h = clamp(h, minSize, maxSize);
  }

  if (contain) {
    if (w > 1) {
      const s = 1 / w;
      w *= s;
      h *= s;
    }
    if (h > 1) {
      const s = 1 / h;
      w *= s;
      h *= s;
    }
    w = Math.min(w, 1);
    h = Math.min(h, 1);
  }

  let cx = clamp(next.transform.cx, 0, 1);
  let cy = clamp(next.transform.cy, 0, 1);
  if (contain) {
    const minCx = Math.min(w / 2, 0.5);
    const maxCx = Math.max(1 - w / 2, 0.5);
    const minCy = Math.min(h / 2, 0.5);
    const maxCy = Math.max(1 - h / 2, 0.5);
    cx = clamp(cx, minCx, maxCx);
    cy = clamp(cy, minCy, maxCy);
  }

  next.transform = {
    cx,
    cy,
    width: w,
    height: h,
    rotation: normalizeAngle(next.transform.rotation),
    anchor: {
      x: clamp(next.transform.anchor.x, 0, 1),
      y: clamp(next.transform.anchor.y, 0, 1),
    },
  };
  return next;
}

// ---------------------------------------------------------------------------
// Geometry helpers (pixel space)
// ---------------------------------------------------------------------------

/** Convert a state to pixel-space frame geometry. */
export function getFrameGeometry(state) {
  const W = state.canvas.width;
  const H = state.canvas.height;
  const t = state.transform;
  return {
    canvasWidth: W,
    canvasHeight: H,
    cx: t.cx * W,
    cy: t.cy * H,
    width: t.width * W,
    height: t.height * H,
    rotation: t.rotation,
  };
}

/** Convert a pixel-space frame + rotation back to normalized transform values. */
export function frameToTransform(frame) {
  return {
    cx: frame.cx / frame.canvasWidth,
    cy: frame.cy / frame.canvasHeight,
    width: frame.width / frame.canvasWidth,
    height: frame.height / frame.canvasHeight,
    rotation: normalizeAngle(frame.rotation),
  };
}

/** Local (unrotated, center-relative) pixel offset for a handle id. */
export function getHandleLocalOffset(frame, handle, options = {}) {
  const hw = frame.width / 2;
  const hh = frame.height / 2;
  if (handle === 'rotate') {
    const dist =
      options.rotateHandleOffset ??
      Math.max(24, 0.12 * Math.min(frame.canvasWidth, frame.canvasHeight));
    return { x: 0, y: -hh - dist };
  }
  const dir = HANDLE_DIRS[handle];
  if (!dir) throw new RangeError(`Unknown handle: ${handle}`);
  return { x: dir.x * hw, y: dir.y * hh };
}

/**
 * Four frame corners in canvas pixels, in order nw, ne, se, sw.
 */
export function getFrameCornersPx(state) {
  const f = getFrameGeometry(state);
  const hw = f.width / 2;
  const hh = f.height / 2;
  const locals = [
    { x: -hw, y: -hh },
    { x: hw, y: -hh },
    { x: hw, y: hh },
    { x: -hw, y: hh },
  ];
  return locals.map((p) => {
    const r = rotateVec(p.x, p.y, f.rotation);
    return { x: f.cx + r.x, y: f.cy + r.y };
  });
}

function pointerToCanvasPx(state, pointer, options = {}) {
  const W = state.canvas.width;
  const H = state.canvas.height;
  const space = options.pointerSpace ?? 'normalized';
  if (space === 'pixel') {
    return { x: pointer.x, y: pointer.y };
  }
  if (space === 'preview') {
    const pv = options.preview;
    if (!pv || !(pv.width > 0) || !(pv.height > 0)) {
      throw new RangeError('pointerSpace "preview" requires options.preview {width,height}');
    }
    return { x: (pointer.x / pv.width) * W, y: (pointer.y / pv.height) * H };
  }
  return { x: pointer.x * W, y: pointer.y * H };
}

// ---------------------------------------------------------------------------
// Handle drag planning
// ---------------------------------------------------------------------------

/**
 * Plan a resize drag for a corner/edge handle.
 *
 * @param {object} state
 * @param {object} drag
 * @param {'nw'|'n'|'ne'|'e'|'se'|'s'|'sw'|'w'} drag.handle
 * @param {{x:number,y:number}} drag.pointer pointer position (normalized by default)
 * @param {{shiftKey?:boolean,altKey?:boolean}} [drag.modifiers]
 *   shiftKey toggles aspect lock, altKey scales from center
 * @param {object} [options]
 * @param {'normalized'|'pixel'|'preview'} [options.pointerSpace]
 * @param {{width:number,height:number}} [options.preview]
 * @param {boolean} [options.aspectLocked] explicit override
 * @param {boolean} [options.scaleFromCenter] explicit override
 * @param {number} [options.aspect] explicit pixel aspect override
 * @param {object} [options.limits]
 * @returns {{
 *   handle:string, state:object, anchor:{x:number,y:number},
 *   aspect:number, aspectLocked:boolean, scaleFromCenter:boolean,
 *   frame:{cx:number,cy:number,width:number,height:number,rotation:number}
 * }}
 */
export function planHandleDrag(state, drag, options = {}) {
  const { handle, pointer, modifiers = {} } = drag;
  if (handle === 'rotate') {
    const rot = planRotationDrag(state, { pointer, modifiers }, options);
    return {
      handle,
      state: rot.state,
      anchor: {
        x: state.transform.cx,
        y: state.transform.cy,
      },
      aspect: state.aspect ?? null,
      aspectLocked: Boolean(state.aspectLocked),
      scaleFromCenter: false,
      rotation: rot.rotation,
      rawRotation: rot.rawRotation,
      snapped: rot.snapped,
      frame: getFrameGeometry(rot.state),
    };
  }
  const dir = HANDLE_DIRS[handle];
  if (!dir) throw new RangeError(`Unknown handle: ${handle}`);

  const f = getFrameGeometry(state);
  const px = pointerToCanvasPx(state, pointer, options);

  const scaleFromCenter =
    options.scaleFromCenter ?? Boolean(modifiers.altKey);

  const aspectLocked =
    options.aspectLocked ??
    (modifiers.shiftKey ? !state.aspectLocked : Boolean(state.aspectLocked));

  const aspect =
    options.aspect ??
    state.aspect ??
    (f.height > 0 ? f.width / f.height : 1);

  // Pointer in frame-local unrotated pixel coords relative to old center.
  const local = rotateVec(px.x - f.cx, px.y - f.cy, -f.rotation);
  const sx = dir.x;
  const sy = dir.y;

  let newW = f.width;
  let newH = f.height;

  if (sx !== 0) {
    newW = scaleFromCenter
      ? Math.max(0, 2 * sx * local.x)
      : Math.max(0, sx * local.x + f.width / 2);
  }
  if (sy !== 0) {
    newH = scaleFromCenter
      ? Math.max(0, 2 * sy * local.y)
      : Math.max(0, sy * local.y + f.height / 2);
  }

  if (aspectLocked && aspect > 0) {
    if (sx !== 0 && sy !== 0) {
      const s = Math.max(newW / f.width, newH / f.height);
      newW = f.width * s;
      newH = f.height * s;
    } else if (sx !== 0) {
      newH = newW / aspect;
    } else {
      newW = newH * aspect;
    }
  }

  // Fixed anchor point in frame-local coords (relative to old center).
  let anchorLocalX = 0;
  let anchorLocalY = 0;
  if (!scaleFromCenter) {
    if (sx !== 0) anchorLocalX = (-sx * f.width) / 2;
    if (sy !== 0) anchorLocalY = (-sy * f.height) / 2;
  }

  // New center offset in frame-local coords (relative to old center).
  let centerLocalX = 0;
  let centerLocalY = 0;
  if (!scaleFromCenter) {
    if (sx !== 0) centerLocalX = anchorLocalX + (sx * newW) / 2;
    if (sy !== 0) centerLocalY = anchorLocalY + (sy * newH) / 2;
  }

  const centerOffset = rotateVec(centerLocalX, centerLocalY, f.rotation);
  const newCxPx = f.cx + centerOffset.x;
  const newCyPx = f.cy + centerOffset.y;

  const anchorOffset = rotateVec(anchorLocalX, anchorLocalY, f.rotation);
  const anchorPx = { x: f.cx + anchorOffset.x, y: f.cy + anchorOffset.y };

  const anchorNorm = {
    x: anchorPx.x / f.canvasWidth,
    y: anchorPx.y / f.canvasHeight,
  };

  let nextState = cloneState(state);
  nextState.transform.cx = newCxPx / f.canvasWidth;
  nextState.transform.cy = newCyPx / f.canvasHeight;
  nextState.transform.width = newW / f.canvasWidth;
  nextState.transform.height = newH / f.canvasHeight;
  nextState.transform.anchor = {
    x: scaleFromCenter ? 0.5 : 0.5 - sx / 2,
    y: scaleFromCenter ? 0.5 : 0.5 - sy / 2,
  };
  nextState.aspectLocked = aspectLocked;
  if (aspectLocked) nextState.aspect = aspect;
  nextState = clampTransform(nextState, options);

  return {
    handle,
    state: nextState,
    anchor: anchorNorm,
    aspect: aspectLocked ? aspect : nextState.aspect,
    aspectLocked,
    scaleFromCenter,
    frame: getFrameGeometry(nextState),
  };
}

/**
 * Plan a rotation-handle drag.
 * Rotation 0 means the rotate handle is straight above the center.
 *
 * @param {object} state
 * @param {{pointer:{x:number,y:number}, modifiers?:object}} drag
 * @param {object} [options]
 * @param {number|false} [options.snapDeg] default 15; 0/false disables snap
 * @param {'normalized'|'pixel'|'preview'} [options.pointerSpace]
 */
export function planRotationDrag(state, drag, options = {}) {
  const { pointer } = drag;
  const f = getFrameGeometry(state);
  const px = pointerToCanvasPx(state, pointer, options);

  const raw = normalizeAngle(radToDeg(Math.atan2(px.y - f.cy, px.x - f.cx)) + 90);

  const snapOption = options.snapDeg ?? ROTATION_SNAP_DEG;
  const snapDeg = snapOption === false ? 0 : Number(snapOption) || 0;
  let rotation = raw;
  let snapped = false;
  if (snapDeg > 0) {
    const s = normalizeAngle(Math.round(raw / snapDeg) * snapDeg);
    snapped = s !== raw;
    rotation = s;
  }

  const nextState = cloneState(state);
  nextState.transform.rotation = rotation;
  return {
    state: nextState,
    rotation,
    rawRotation: raw,
    snapped,
    snapDeg,
  };
}

// ---------------------------------------------------------------------------
// Crop area & aspect presets
// ---------------------------------------------------------------------------

/** Resolve a preset name/number/string to a pixel aspect ratio. */
export function resolveAspect(preset) {
  if (typeof preset === 'number' && preset > 0 && Number.isFinite(preset)) {
    return preset;
  }
  if (typeof preset === 'string') {
    if (Object.prototype.hasOwnProperty.call(ASPECT_PRESETS, preset)) {
      return ASPECT_PRESETS[preset];
    }
    const m = /^\s*(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)\s*$/.exec(preset);
    if (m) {
      const a = Number(m[1]);
      const b = Number(m[2]);
      if (a > 0 && b > 0) return a / b;
    }
  }
  throw new RangeError(`Unknown aspect preset: ${String(preset)}`);
}

function presetNameFor(aspect) {
  if (typeof aspect !== 'number') return null;
  for (const [name, value] of Object.entries(ASPECT_PRESETS)) {
    if (Math.abs(value - aspect) < 1e-9) return name;
  }
  return null;
}

/**
 * Fit the frame to an aspect preset (16:9, 9:16, 1:1, 4:5, numeric or "W:H").
 * By default fits the largest rect of that aspect inside the canvas, centered
 * on the current center (then clamped). Set options.fitTo = 'frame' to fit
 * inside the current frame instead.
 *
 * @param {object} state
 * @param {string|number} preset
 * @param {object} [options]
 * @param {'canvas'|'frame'} [options.fitTo]
 * @param {boolean} [options.locked] default true
 */
export function applyAspectPreset(state, preset, options = {}) {
  const aspect = resolveAspect(preset);
  const W = state.canvas.width;
  const H = state.canvas.height;
  const fitTo = options.fitTo ?? 'canvas';

  let boxW = W;
  let boxH = H;
  if (fitTo === 'frame') {
    const f = getFrameGeometry(state);
    boxW = f.width;
    boxH = f.height;
  }

  let pw = boxW;
  let ph = boxW / aspect;
  if (ph > boxH) {
    ph = boxH;
    pw = boxH * aspect;
  }

  const next = cloneState(state);
  next.transform.width = pw / W;
  next.transform.height = ph / H;
  next.transform.anchor = { x: 0.5, y: 0.5 };
  next.aspect = aspect;
  next.aspectLocked = options.locked ?? true;
  next.cropAspect = typeof preset === 'string' ? preset : presetNameFor(aspect);
  return clampTransform(next, options);
}

/**
 * Compute the crop rectangle relative to the original/source canvas.
 * The unrotated frame rect is exposed as `normalized` / `source`; the rotated
 * footprint is exposed as `polygon` (4 corners) and its AABB as `bounds`.
 *
 * @param {object} state
 * @returns {{
 *   rotation:number,
 *   normalized:{x:number,y:number,width:number,height:number},
 *   source:{x:number,y:number,width:number,height:number},
 *   sourceRounded:{x:number,y:number,width:number,height:number},
 *   bounds:{x:number,y:number,width:number,height:number},
 *   clippedBounds:{x:number,y:number,width:number,height:number},
 *   polygon:Array<{x:number,y:number}>,
 *   aspect:number
 * }}
 */
export function computeCropRect(state) {
  const W = state.canvas.width;
  const H = state.canvas.height;
  const t = state.transform;
  const normalized = {
    x: t.cx - t.width / 2,
    y: t.cy - t.height / 2,
    width: t.width,
    height: t.height,
  };
  const source = {
    x: normalized.x * W,
    y: normalized.y * H,
    width: normalized.width * W,
    height: normalized.height * H,
  };
  const sourceRounded = {
    x: Math.round(source.x),
    y: Math.round(source.y),
    width: Math.round(source.width),
    height: Math.round(source.height),
  };
  const polygon = getFrameCornersPx(state);
  const xs = polygon.map((p) => p.x);
  const ys = polygon.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const bounds = {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  };
  const clipX1 = clamp(minX, 0, W);
  const clipX2 = clamp(maxX, 0, W);
  const clipY1 = clamp(minY, 0, H);
  const clipY2 = clamp(maxY, 0, H);
  const clippedBounds = {
    x: clipX1,
    y: clipY1,
    width: Math.max(0, clipX2 - clipX1),
    height: Math.max(0, clipY2 - clipY1),
  };
  return {
    rotation: t.rotation,
    normalized,
    source,
    sourceRounded,
    bounds,
    clippedBounds,
    polygon,
    aspect: source.height > 0 ? source.width / source.height : 0,
  };
}

/**
 * Evaluate whether the crop frame stays inside the safe area and the canvas.
 *
 * @param {object} state
 * @param {object} [options]
 * @param {number} [options.safeMargin] normalized per-side margin (default 0.05)
 * @returns {{
 *   safe:boolean, insideCanvas:boolean,
 *   warnings:Array<{code:string,severity:'warning'|'error',message:string}>,
 *   overflow:{left:number,right:number,top:number,bottom:number},
 *   canvasOverflow:{left:number,right:number,top:number,bottom:number},
 *   safeRect:{x:number,y:number,width:number,height:number}
 * }}
 */
export function evaluateSafeArea(state, options = {}) {
  const margin = clamp(
    options.safeMargin ?? DEFAULT_LIMITS.safeMargin,
    0,
    0.45,
  );
  const W = state.canvas.width;
  const H = state.canvas.height;
  const cornersPx = getFrameCornersPx(state);
  const corners = cornersPx.map((p) => ({ x: p.x / W, y: p.y / H }));

  const safeRect = {
    x: margin,
    y: margin,
    width: 1 - margin * 2,
    height: 1 - margin * 2,
  };
  const safeRight = safeRect.x + safeRect.width;
  const safeBottom = safeRect.y + safeRect.height;

  const overflow = { left: 0, right: 0, top: 0, bottom: 0 };
  const canvasOverflow = { left: 0, right: 0, top: 0, bottom: 0 };

  for (const c of corners) {
    overflow.left = Math.max(overflow.left, safeRect.x - c.x);
    overflow.right = Math.max(overflow.right, c.x - safeRight);
    overflow.top = Math.max(overflow.top, safeRect.y - c.y);
    overflow.bottom = Math.max(overflow.bottom, c.y - safeBottom);

    canvasOverflow.left = Math.max(canvasOverflow.left, -c.x);
    canvasOverflow.right = Math.max(canvasOverflow.right, c.x - 1);
    canvasOverflow.top = Math.max(canvasOverflow.top, -c.y);
    canvasOverflow.bottom = Math.max(canvasOverflow.bottom, c.y - 1);
  }

  const insideCanvas = Object.values(canvasOverflow).every((v) => v <= 1e-9);
  const safe = insideCanvas && Object.values(overflow).every((v) => v <= 1e-9);

  const warnings = [];
  if (!insideCanvas) {
    warnings.push({
      code: 'OUT_OF_CANVAS',
      severity: 'error',
      message: 'Crop frame extends outside the source canvas.',
    });
  }
  if (!safe) {
    warnings.push({
      code: 'OUT_OF_SAFE_AREA',
      severity: 'warning',
      message: 'Crop frame leaves the safe area margin.',
    });
  }

  return {
    safe,
    insideCanvas,
    warnings,
    overflow,
    canvasOverflow,
    safeRect,
  };
}

// ---------------------------------------------------------------------------
// Numeric input sync
// ---------------------------------------------------------------------------

/** Numeric values for UI inputs (center/size in percent, rotation in deg). */
export function getNumericValues(state) {
  const W = state.canvas.width;
  const H = state.canvas.height;
  const t = state.transform;
  const pixelAspect =
    t.width * W > 0 && t.height * H > 0
      ? (t.width * W) / (t.height * H)
      : 0;
  return {
    centerX: round(t.cx * 100, 2),
    centerY: round(t.cy * 100, 2),
    width: round(t.width * 100, 2),
    height: round(t.height * 100, 2),
    rotation: round(t.rotation, 2),
    aspect: round(pixelAspect, 4),
    aspectPreset: state.cropAspect ?? presetNameFor(pixelAspect),
    aspectLocked: Boolean(state.aspectLocked),
  };
}

/**
 * Apply numeric input values back to the state, then clamp.
 * @param {object} state
 * @param {object} values
 * @param {object} [options]
 * @param {'percent'|'normalized'} [options.unit] default 'percent'
 */
export function applyNumericInput(state, values, options = {}) {
  const unit = options.unit ?? 'percent';
  const factor = unit === 'percent' ? 100 : 1;
  const next = cloneState(state);
  const t = next.transform;

  if (values.centerX !== undefined) t.cx = Number(values.centerX) / factor;
  if (values.centerY !== undefined) t.cy = Number(values.centerY) / factor;
  if (values.width !== undefined) t.width = Number(values.width) / factor;
  if (values.height !== undefined) t.height = Number(values.height) / factor;
  if (values.rotation !== undefined) {
    t.rotation = normalizeAngle(Number(values.rotation));
  }
  if (values.anchor) {
    t.anchor = {
      x: clamp(Number(values.anchor.x ?? t.anchor.x), 0, 1),
      y: clamp(Number(values.anchor.y ?? t.anchor.y), 0, 1),
    };
  }
  if (values.aspectLocked !== undefined) {
    next.aspectLocked = Boolean(values.aspectLocked);
  }
  if (values.aspect !== undefined) {
    next.aspect = values.aspect === null ? null : Number(values.aspect);
  }
  return clampTransform(next, options);
}

// ---------------------------------------------------------------------------
// Preview display state
// ---------------------------------------------------------------------------

function defaultPreviewSize(state, options) {
  const pv = options.preview;
  const W = state.canvas.width;
  const H = state.canvas.height;
  if (pv?.width > 0 && pv?.height > 0) {
    return { width: pv.width, height: pv.height };
  }
  const width = options.previewWidth ?? 800;
  return { width, height: (width * H) / W };
}

/**
 * Compute the full preview display state (DOM-free): frame & handle positions
 * in preview pixels, guide/thirds visibility & line geometry, and numeric
 * input sync values.
 *
 * @param {object} state
 * @param {object} [options]
 * @param {{width:number,height:number}} [options.preview] preview size in px
 * @param {number} [options.previewWidth] used if options.preview is absent
 * @param {boolean} [options.showGuides] default true
 * @param {boolean} [options.showThirds] default true
 * @param {boolean} [options.showCenter] default false
 * @param {boolean} [options.showSafeArea] default true
 * @param {boolean} [options.showRotationHandle] default true
 * @param {number} [options.rotateHandleOffset] preview px above top edge
 * @param {number} [options.safeMargin]
 */
export function computePreviewState(state, options = {}) {
  const W = state.canvas.width;
  const H = state.canvas.height;
  const pv = defaultPreviewSize(state, options);
  const sx = pv.width / W;
  const sy = pv.height / H;
  const t = state.transform;

  const cx = t.cx * pv.width;
  const cy = t.cy * pv.height;
  const width = t.width * pv.width;
  const height = t.height * pv.height;
  const rotation = t.rotation;

  const showGuides = options.showGuides ?? true;
  const showThirds = options.showThirds ?? true;
  const showCenter = options.showCenter ?? false;
  const showSafeArea = options.showSafeArea ?? true;
  const showRotationHandle = options.showRotationHandle ?? true;

  const rotateOffset =
    options.rotateHandleOffset ??
    Math.max(24, 0.12 * Math.min(pv.width, pv.height));

  const previewFrame = {
    canvasWidth: pv.width,
    canvasHeight: pv.height,
    cx,
    cy,
    width,
    height,
    rotation,
  };

  const toPreview = (local) => {
    const r = rotateVec(local.x, local.y, rotation);
    return { x: cx + r.x, y: cy + r.y };
  };

  const handles = HANDLE_IDS.map((id) => {
    const local = getHandleLocalOffset(
      {
        width,
        height,
        canvasWidth: pv.width,
        canvasHeight: pv.height,
      },
      id,
      { rotateHandleOffset: rotateOffset },
    );
    const p = toPreview(local);
    return {
      id,
      kind: id === 'rotate' ? 'rotate' : id.length === 2 ? 'corner' : 'edge',
      x: p.x,
      y: p.y,
      cursor: HANDLE_CURSORS[id],
      visible: id === 'rotate' ? showRotationHandle : true,
    };
  });

  const hw = width / 2;
  const hh = height / 2;
  const thirdLines = [];
  for (const frac of [1 / 3, 2 / 3]) {
    const lx = -hw + width * frac;
    thirdLines.push({
      x1: toPreview({ x: lx, y: -hh }).x,
      y1: toPreview({ x: lx, y: -hh }).y,
      x2: toPreview({ x: lx, y: hh }).x,
      y2: toPreview({ x: lx, y: hh }).y,
    });
    const ly = -hh + height * frac;
    thirdLines.push({
      x1: toPreview({ x: -hw, y: ly }).x,
      y1: toPreview({ x: -hw, y: ly }).y,
      x2: toPreview({ x: hw, y: ly }).x,
      y2: toPreview({ x: hw, y: ly }).y,
    });
  }
  // split vertical / horizontal thirds for easier rendering
  const thirdsVertical = [];
  const thirdsHorizontal = [];
  for (const frac of [1 / 3, 2 / 3]) {
    const lx = -hw + width * frac;
    thirdsVertical.push({
      x1: toPreview({ x: lx, y: -hh }).x,
      y1: toPreview({ x: lx, y: -hh }).y,
      x2: toPreview({ x: lx, y: hh }).x,
      y2: toPreview({ x: lx, y: hh }).y,
    });
    const ly = -hh + height * frac;
    thirdsHorizontal.push({
      x1: toPreview({ x: -hw, y: ly }).x,
      y1: toPreview({ x: -hw, y: ly }).y,
      x2: toPreview({ x: hw, y: ly }).x,
      y2: toPreview({ x: hw, y: ly }).y,
    });
  }

  const centerLines = {
    vertical: [
      {
        x1: toPreview({ x: 0, y: -hh }).x,
        y1: toPreview({ x: 0, y: -hh }).y,
        x2: toPreview({ x: 0, y: hh }).x,
        y2: toPreview({ x: 0, y: hh }).y,
      },
    ],
    horizontal: [
      {
        x1: toPreview({ x: -hw, y: 0 }).x,
        y1: toPreview({ x: -hw, y: 0 }).y,
        x2: toPreview({ x: hw, y: 0 }).x,
        y2: toPreview({ x: hw, y: 0 }).y,
      },
    ],
  };

  const safe = evaluateSafeArea(state, {
    safeMargin: options.safeMargin ?? DEFAULT_LIMITS.safeMargin,
  });

  const safeRect = {
    x: safe.safeRect.x * pv.width,
    y: safe.safeRect.y * pv.height,
    width: safe.safeRect.width * pv.width,
    height: safe.safeRect.height * pv.height,
  };

  return {
    size: { width: pv.width, height: pv.height },
    frame: previewFrame,
    handles,
    guides: {
      visible: showGuides,
      thirds: {
        visible: showGuides && showThirds,
        vertical: thirdsVertical,
        horizontal: thirdsHorizontal,
        lines: thirdLines,
      },
      center: {
        visible: showGuides && showCenter,
        vertical: centerLines.vertical,
        horizontal: centerLines.horizontal,
      },
      safeArea: {
        visible: showGuides && showSafeArea,
        rect: safeRect,
      },
    },
    numeric: getNumericValues(state),
    cropRect: computeCropRect(state),
    safeArea: safe,
    aspectLocked: Boolean(state.aspectLocked),
  };
}

// ---------------------------------------------------------------------------
// Action / recipe API (DOM-free, AI-callable)
// ---------------------------------------------------------------------------

/**
 * Apply one action and return { state, result }.
 * Action types:
 *  - dragHandle: { handle, pointer, modifiers?, options? }
 *  - rotate: { pointer, snapDeg?, options? }
 *  - setAspectPreset: { preset, fitTo? }
 *  - setAspectLock: { locked, aspect? }
 *  - setNumeric: { values, unit? }
 *  - setRotation: { rotation }
 *  - setTransform: { cx?, cy?, width?, height?, rotation? }
 *  - clamp: { options? }
 *  - query: { query: 'cropRect'|'safeArea'|'preview'|'numeric', options? }
 */
export function evaluateAction(state, action, options = {}) {
  if (!action || typeof action.type !== 'string') {
    throw new TypeError('action must have a string type');
  }
  const actOptions = { ...options, ...(action.options ?? {}) };
  switch (action.type) {
    case 'dragHandle': {
      const plan = planHandleDrag(
        state,
        {
          handle: action.handle,
          pointer: action.pointer,
          modifiers: action.modifiers,
        },
        actOptions,
      );
      return { state: plan.state, result: plan };
    }
    case 'rotate': {
      const plan = planRotationDrag(
        state,
        { pointer: action.pointer, modifiers: action.modifiers },
        actOptions,
      );
      return { state: plan.state, result: plan };
    }
    case 'setAspectPreset': {
      const next = applyAspectPreset(state, action.preset, {
        ...actOptions,
        fitTo: action.fitTo ?? actOptions.fitTo,
        locked: action.locked ?? actOptions.locked,
      });
      return { state: next, result: { aspect: next.aspect } };
    }
    case 'setAspectLock': {
      const next = cloneState(state);
      next.aspectLocked = Boolean(action.locked);
      if (action.aspect !== undefined) {
        next.aspect = action.aspect === null ? null : Number(action.aspect);
      } else if (next.aspectLocked && next.aspect == null) {
        const f = getFrameGeometry(next);
        next.aspect = f.width / f.height;
      }
      const clamped = clampTransform(next, actOptions);
      return { state: clamped, result: { aspectLocked: clamped.aspectLocked, aspect: clamped.aspect } };
    }
    case 'setNumeric': {
      const next = applyNumericInput(
        state,
        action.values ?? {},
        { ...actOptions, unit: action.unit ?? actOptions.unit },
      );
      return { state: next, result: getNumericValues(next) };
    }
    case 'setRotation': {
      const next = cloneState(state);
      next.transform.rotation = normalizeAngle(Number(action.rotation));
      const clamped = clampTransform(next, actOptions);
      return { state: clamped, result: { rotation: clamped.transform.rotation } };
    }
    case 'setTransform': {
      const next = cloneState(state);
      const map = {
        cx: 'cx',
        cy: 'cy',
        width: 'width',
        height: 'height',
        rotation: 'rotation',
      };
      for (const [key, prop] of Object.entries(map)) {
        if (action[key] !== undefined) next.transform[prop] = Number(action[key]);
      }
      if (action.anchor) {
        next.transform.anchor = {
          x: Number(action.anchor.x ?? next.transform.anchor.x),
          y: Number(action.anchor.y ?? next.transform.anchor.y),
        };
      }
      const clamped = clampTransform(next, actOptions);
      return { state: clamped, result: getNumericValues(clamped) };
    }
    case 'clamp': {
      return { state: clampTransform(state, actOptions), result: null };
    }
    case 'query': {
      const q = action.query;
      if (q === 'cropRect') {
        return { state, result: computeCropRect(state, actOptions) };
      }
      if (q === 'safeArea') {
        return { state, result: evaluateSafeArea(state, actOptions) };
      }
      if (q === 'preview') {
        return { state, result: computePreviewState(state, actOptions) };
      }
      if (q === 'numeric') {
        return { state, result: getNumericValues(state) };
      }
      throw new RangeError(`Unknown query: ${String(q)}`);
    }
    default:
      throw new RangeError(`Unknown action type: ${action.type}`);
  }
}

/** Pure reducer: apply one action, return the new state. */
export function applyAction(state, action, options = {}) {
  return evaluateAction(state, action, options).state;
}

/**
 * Run a declarative recipe.
 *
 * @param {object} recipe
 * @param {{width:number,height:number}} [recipe.canvas]
 * @param {object} [recipe.transform]
 * @param {boolean} [recipe.aspectLocked]
 * @param {number|null} [recipe.aspect]
 * @param {Array<object>} recipe.actions
 * @param {object} [recipe.options]
 * @returns {{ state:object, steps:Array<{action:object,state:object,result:any}>, results:any[] }}
 */
export function runRecipe(recipe = {}) {
  if (!Array.isArray(recipe.actions)) {
    throw new TypeError('recipe.actions must be an array');
  }
  let state = createInitialState({
    canvas: recipe.canvas,
    transform: recipe.transform,
    aspectLocked: recipe.aspectLocked,
    aspect: recipe.aspect,
    cropAspect: recipe.cropAspect,
    ...(recipe.options ?? {}),
  });
  const steps = [];
  const results = [];
  for (const action of recipe.actions) {
    const out = evaluateAction(state, action, recipe.options ?? {});
    state = out.state;
    steps.push({ action, state, result: out.result });
    results.push(out.result);
  }
  return { state, steps, results };
}

const api = {
  ASPECT_PRESETS,
  RESIZE_HANDLES,
  HANDLE_IDS,
  ROTATION_SNAP_DEG,
  DEFAULT_LIMITS,
  degToRad,
  radToDeg,
  normalizeAngle,
  createInitialState,
  clampTransform,
  getFrameGeometry,
  frameToTransform,
  getHandleLocalOffset,
  getFrameCornersPx,
  planHandleDrag,
  planRotationDrag,
  resolveAspect,
  applyAspectPreset,
  computeCropRect,
  evaluateSafeArea,
  getNumericValues,
  applyNumericInput,
  computePreviewState,
  evaluateAction,
  applyAction,
  runRecipe,
};

export default api;
