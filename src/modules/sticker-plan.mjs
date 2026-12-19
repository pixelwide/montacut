// 몬타컷 스티커 배치 계획 순수 함수 모듈.
// 좌표계는 캔버스 픽셀 기준, 원점은 좌상단(0, 0), x는 오른쪽, y는 아래쪽이다.
// 스티커의 x/y는 회전 전 사각형의 중심점이며 rotation은 시계방향 각도(도)다.
// 입력을 변경하지 않으며 같은 입력에 같은 결과를 반환한다.

export const STICKER_LIMITS = Object.freeze({
  minWidth: 1,
  minHeight: 1,
  maxWidth: 16384,
  maxHeight: 16384,
  minOpacity: 0,
  maxOpacity: 1,
});

export const ISSUE_CODES = Object.freeze({
  INVALID_INPUT: 'INVALID_INPUT',
  INVALID_ID: 'INVALID_ID',
  INVALID_ASSET_ID: 'INVALID_ASSET_ID',
  INVALID_X: 'INVALID_X',
  INVALID_Y: 'INVALID_Y',
  INVALID_WIDTH: 'INVALID_WIDTH',
  INVALID_HEIGHT: 'INVALID_HEIGHT',
  INVALID_ROTATION: 'INVALID_ROTATION',
  INVALID_OPACITY: 'INVALID_OPACITY',
  INVALID_Z_INDEX: 'INVALID_Z_INDEX',
  INVALID_FLIP_X: 'INVALID_FLIP_X',
  INVALID_FLIP_Y: 'INVALID_FLIP_Y',
  INVALID_START: 'INVALID_START',
  INVALID_END: 'INVALID_END',
  TIMING_ORDER: 'TIMING_ORDER',
  TIMING_OUT_OF_RANGE: 'TIMING_OUT_OF_RANGE',
  TIMING_TOO_SHORT: 'TIMING_TOO_SHORT',
  TIMING_FRAME_MISALIGNED: 'TIMING_FRAME_MISALIGNED',
  TIMING_CLAMPED: 'TIMING_CLAMPED',
  STICKER_OUTSIDE_CANVAS: 'STICKER_OUTSIDE_CANVAS',
  OUTSIDE_SAFE_AREA: 'OUTSIDE_SAFE_AREA',
  CLAMPED_TO_SAFE_AREA: 'CLAMPED_TO_SAFE_AREA',
  STICKER_BIGGER_THAN_SAFE_AREA: 'STICKER_BIGGER_THAN_SAFE_AREA',
  DUPLICATE_ID: 'DUPLICATE_ID',
});

const EPSILON = 1e-9;
const FRAME_EPSILON = 1e-6;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function round6(value) {
  const rounded = Number(value.toFixed(6));
  return Object.is(rounded, -0) ? 0 : rounded;
}

function cleanTrig(value) {
  return Math.abs(value) < 1e-12 ? 0 : value;
}

function assertFiniteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name}은(는) 유한수여야 합니다.`);
  }
  return value;
}

function assertPositiveNumber(value, name) {
  assertFiniteNumber(value, name);
  if (value <= 0) {
    throw new RangeError(`${name}은(는) 0보다 커야 합니다.`);
  }
  return value;
}

function assertNonNegativeNumber(value, name) {
  assertFiniteNumber(value, name);
  if (value < 0) {
    throw new RangeError(`${name}은(는) 0 이상이어야 합니다.`);
  }
  return value;
}

function validateCanvas(canvas, name = 'canvas') {
  if (!isPlainObject(canvas)) {
    throw new TypeError(`${name}은(는) 객체여야 합니다.`);
  }
  assertPositiveNumber(canvas.width, `${name}.width`);
  assertPositiveNumber(canvas.height, `${name}.height`);
  return { width: canvas.width, height: canvas.height };
}

function validateRect(rect, name) {
  if (!isPlainObject(rect)) {
    throw new TypeError(`${name}은(는) 객체여야 합니다.`);
  }
  assertFiniteNumber(rect.x, `${name}.x`);
  assertFiniteNumber(rect.y, `${name}.y`);
  assertPositiveNumber(rect.width, `${name}.width`);
  assertPositiveNumber(rect.height, `${name}.height`);
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}

function normalizeContext(context) {
  if (context === undefined || context === null) {
    return { durationMs: undefined, fps: undefined, minDurationMs: 0, canvas: undefined, safeArea: undefined };
  }
  if (!isPlainObject(context)) {
    throw new TypeError('context는 객체여야 합니다.');
  }

  let durationMs;
  if (context.durationMs !== undefined) {
    durationMs = assertPositiveNumber(context.durationMs, 'durationMs');
  }

  let fps;
  if (context.fps !== undefined) {
    fps = assertPositiveNumber(context.fps, 'fps');
  }

  let minDurationMs = 0;
  if (context.minDurationMs !== undefined) {
    minDurationMs = assertNonNegativeNumber(context.minDurationMs, 'minDurationMs');
  }

  let canvas;
  if (context.canvas !== undefined) {
    canvas = validateCanvas(context.canvas, 'canvas');
  }

  let safeArea;
  if (context.safeArea !== undefined) {
    safeArea = validateRect(context.safeArea, 'safeArea');
  }

  return { durationMs, fps, minDurationMs, canvas, safeArea };
}

function rectContainsRect(outer, inner) {
  return (
    inner.x >= outer.x - EPSILON &&
    inner.y >= outer.y - EPSILON &&
    inner.x + inner.width <= outer.x + outer.width + EPSILON &&
    inner.y + inner.height <= outer.y + outer.height + EPSILON
  );
}

function insetRect(rect, margin, name) {
  const area = validateRect(rect, name);
  assertNonNegativeNumber(margin, 'margin');
  const width = area.width - margin * 2;
  const height = area.height - margin * 2;
  if (width <= 0 || height <= 0) {
    throw new RangeError(`${name}에서 margin을 적용한 영역이 비어 있습니다.`);
  }
  return {
    x: area.x + margin,
    y: area.y + margin,
    width,
    height,
  };
}

/**
 * 회전 각도를 (-180, 180] 범위로 정규화한다.
 * @param {number} deg
 */
export function normalizeRotation(deg) {
  if (typeof deg !== 'number' || !Number.isFinite(deg)) {
    throw new RangeError('rotation은 유한수여야 합니다.');
  }
  let r = deg % 360;
  if (r > 180) r -= 360;
  if (r <= -180) r += 360;
  return round6(r === 0 ? 0 : r);
}

/**
 * 안전영역을 캔버스와 교집합한 뒤 margin만큼 안쪽으로 줄인다.
 * @param {{width:number,height:number}} canvas
 * @param {{x:number,y:number,width:number,height:number}|null} [safeArea]
 * @param {number} [margin]
 */
export function resolveSafeArea(canvas, safeArea = null, margin = 0) {
  const cv = validateCanvas(canvas, 'canvas');
  assertNonNegativeNumber(margin, 'margin');

  const base = safeArea === null || safeArea === undefined
    ? { x: 0, y: 0, width: cv.width, height: cv.height }
    : validateRect(safeArea, 'safeArea');

  const x1 = Math.max(base.x, 0);
  const y1 = Math.max(base.y, 0);
  const x2 = Math.min(base.x + base.width, cv.width);
  const y2 = Math.min(base.y + base.height, cv.height);

  if (x2 <= x1 + EPSILON || y2 <= y1 + EPSILON) {
    throw new RangeError('safeArea가 캔버스와 겹치지 않습니다.');
  }

  const clipped = { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
  const inset = insetRect(clipped, margin, 'safeArea');
  return {
    x: round6(inset.x),
    y: round6(inset.y),
    width: round6(inset.width),
    height: round6(inset.height),
  };
}

/**
 * 중심점·크기·회전을 가진 사각형의 축 정렬 경계 상자(AABB)를 계산한다.
 * @param {{x:number,y:number,width:number,height:number}} rect x/y는 중심점
 * @param {number} [rotationDeg]
 */
export function rotatedBounds(rect, rotationDeg = 0) {
  if (!isPlainObject(rect)) {
    throw new TypeError('rect는 객체여야 합니다.');
  }
  const x = assertFiniteNumber(rect.x, 'rect.x');
  const y = assertFiniteNumber(rect.y, 'rect.y');
  const width = assertPositiveNumber(rect.width, 'rect.width');
  const height = assertPositiveNumber(rect.height, 'rect.height');
  const rotation = normalizeRotation(rotationDeg);
  const rad = (rotation * Math.PI) / 180;
  const cos = cleanTrig(Math.abs(Math.cos(rad)));
  const sin = cleanTrig(Math.abs(Math.sin(rad)));

  const boundsWidth = width * cos + height * sin;
  const boundsHeight = width * sin + height * cos;

  return {
    x: round6(x - boundsWidth / 2),
    y: round6(y - boundsHeight / 2),
    width: round6(boundsWidth),
    height: round6(boundsHeight),
  };
}

/**
 * 스티커 중심을 안전영역 안으로 클램프한다.
 * 스티커의 회전 AABB가 안전영역보다 크면 해당 축의 중앙에 배치하고 overflow를 표시한다.
 * @param {{x:number,y:number,width:number,height:number,rotation?:number}} sticker
 * @param {{x:number,y:number,width:number,height:number}} safeArea
 * @param {{margin?:number}} [options]
 */
export function clampToSafeArea(sticker, safeArea, options = {}) {
  if (!isPlainObject(sticker)) {
    throw new TypeError('sticker는 객체여야 합니다.');
  }
  if (!isPlainObject(options)) {
    throw new TypeError('options는 객체여야 합니다.');
  }
  const margin = options.margin === undefined ? 0 : options.margin;
  const area = insetRect(safeArea, margin, 'safeArea');

  const x = assertFiniteNumber(sticker.x, 'sticker.x');
  const y = assertFiniteNumber(sticker.y, 'sticker.y');
  const width = assertPositiveNumber(sticker.width, 'sticker.width');
  const height = assertPositiveNumber(sticker.height, 'sticker.height');
  const rotation = normalizeRotation(sticker.rotation === undefined ? 0 : sticker.rotation);

  const initialBounds = rotatedBounds({ x, y, width, height }, rotation);
  const halfW = initialBounds.width / 2;
  const halfH = initialBounds.height / 2;

  let newX;
  let overflowX = false;
  const minX = area.x + halfW;
  const maxX = area.x + area.width - halfW;
  if (minX <= maxX + EPSILON) {
    newX = Math.min(Math.max(x, minX), maxX);
  } else {
    newX = area.x + area.width / 2;
    overflowX = true;
  }

  let newY;
  let overflowY = false;
  const minY = area.y + halfH;
  const maxY = area.y + area.height - halfH;
  if (minY <= maxY + EPSILON) {
    newY = Math.min(Math.max(y, minY), maxY);
  } else {
    newY = area.y + area.height / 2;
    overflowY = true;
  }

  const clampedX = round6(newX);
  const clampedY = round6(newY);
  const clamped = Math.abs(clampedX - x) > EPSILON || Math.abs(clampedY - y) > EPSILON;

  return {
    x: clampedX,
    y: clampedY,
    clamped,
    dx: round6(clampedX - x),
    dy: round6(clampedY - y),
    overflow: overflowX || overflowY,
    overflowX,
    overflowY,
    bounds: rotatedBounds({ x: clampedX, y: clampedY, width, height }, rotation),
    safeArea: {
      x: round6(area.x),
      y: round6(area.y),
      width: round6(area.width),
      height: round6(area.height),
    },
  };
}

/**
 * 표시 구간(startMs/endMs)을 검증·정규화한다.
 * @param {{startMs?:number,endMs?:number}} timing
 * @param {{durationMs?:number,fps?:number,minDurationMs?:number}} [context]
 */
export function validateTiming(timing, context = {}) {
  const ctx = normalizeContext(context);
  const errors = [];
  const warnings = [];

  const pushError = (code, field, message) => errors.push({ code, field, message });
  const pushWarning = (code, field, message) => warnings.push({ code, field, message });

  if (!isPlainObject(timing)) {
    pushError(ISSUE_CODES.INVALID_INPUT, 'timing', '타이밍은 객체여야 합니다.');
    return { ok: false, errors, warnings, timing: null };
  }

  const startMs = timing.startMs === undefined ? 0 : timing.startMs;
  const endMs = timing.endMs === undefined ? ctx.durationMs : timing.endMs;

  const startValid = typeof startMs === 'number' && Number.isFinite(startMs) && startMs >= 0;
  const endValid = typeof endMs === 'number' && Number.isFinite(endMs) && endMs >= 0;

  if (!startValid) {
    pushError(ISSUE_CODES.INVALID_START, 'startMs', 'startMs는 0 이상의 유한수여야 합니다.');
  }
  if (!endValid) {
    pushError(ISSUE_CODES.INVALID_END, 'endMs', 'endMs는 0 이상의 유한수여야 합니다.');
  }

  if (startValid && endValid) {
    if (endMs <= startMs + EPSILON) {
      pushError(ISSUE_CODES.TIMING_ORDER, 'endMs', 'endMs는 startMs보다 커야 합니다.');
    } else {
      const durationMs = endMs - startMs;
      if (durationMs + EPSILON < ctx.minDurationMs) {
        pushError(
          ISSUE_CODES.TIMING_TOO_SHORT,
          'endMs',
          `표시 구간은 최소 ${ctx.minDurationMs}ms 이상이어야 합니다.`,
        );
      }
      if (ctx.durationMs !== undefined) {
        if (startMs >= ctx.durationMs - EPSILON || endMs > ctx.durationMs + EPSILON) {
          pushError(
            ISSUE_CODES.TIMING_OUT_OF_RANGE,
            'endMs',
            `표시 구간은 프로젝트 길이 ${ctx.durationMs}ms 안에 있어야 합니다.`,
          );
        }
      }
      if (ctx.fps !== undefined) {
        const startFrame = (startMs * ctx.fps) / 1000;
        const endFrame = (endMs * ctx.fps) / 1000;
        const startAligned = Math.abs(startFrame - Math.round(startFrame)) <= FRAME_EPSILON;
        const endAligned = Math.abs(endFrame - Math.round(endFrame)) <= FRAME_EPSILON;
        if (!startAligned || !endAligned) {
          pushWarning(
            ISSUE_CODES.TIMING_FRAME_MISALIGNED,
            'timing',
            `${ctx.fps}fps 프레임 경계에 맞지 않는 표시 구간입니다.`,
          );
        }
      }
    }
  }

  const ok = errors.length === 0;
  return {
    ok,
    errors,
    warnings,
    timing: ok
      ? {
          startMs,
          endMs,
          durationMs: round6(endMs - startMs),
        }
      : null,
  };
}

/**
 * 스티커 스펙의 위치·크기·회전·투명도·타이밍 등을 검증·정규화한다.
 * @param {object} input
 * @param {{durationMs?:number,fps?:number,minDurationMs?:number,canvas?:{width:number,height:number},safeArea?:{x:number,y:number,width:number,height:number}}} [context]
 */
export function validateStickerSpec(input, context = {}) {
  const ctx = normalizeContext(context);
  const errors = [];
  const warnings = [];

  const pushError = (code, field, message) => errors.push({ code, field, message });
  const pushWarning = (code, field, message) => warnings.push({ code, field, message });

  if (!isPlainObject(input)) {
    pushError(ISSUE_CODES.INVALID_INPUT, 'sticker', '스티커 스펙은 객체여야 합니다.');
    return { ok: false, errors, warnings, spec: null };
  }

  let id = null;
  if (typeof input.id !== 'string' || input.id.trim().length === 0) {
    pushError(ISSUE_CODES.INVALID_ID, 'id', 'id는 비어 있지 않은 문자열이어야 합니다.');
  } else {
    id = input.id.trim();
  }

  const rawAssetId = input.assetId !== undefined ? input.assetId : input.src;
  let assetId = null;
  if (typeof rawAssetId !== 'string' || rawAssetId.trim().length === 0) {
    pushError(ISSUE_CODES.INVALID_ASSET_ID, 'assetId', 'assetId는 비어 있지 않은 문자열이어야 합니다.');
  } else {
    assetId = rawAssetId.trim();
  }

  let x = null;
  if (typeof input.x !== 'number' || !Number.isFinite(input.x)) {
    pushError(ISSUE_CODES.INVALID_X, 'x', 'x는 유한수여야 합니다.');
  } else {
    x = input.x;
  }

  let y = null;
  if (typeof input.y !== 'number' || !Number.isFinite(input.y)) {
    pushError(ISSUE_CODES.INVALID_Y, 'y', 'y는 유한수여야 합니다.');
  } else {
    y = input.y;
  }

  let width = null;
  if (
    typeof input.width !== 'number' ||
    !Number.isFinite(input.width) ||
    input.width < STICKER_LIMITS.minWidth ||
    input.width > STICKER_LIMITS.maxWidth
  ) {
    pushError(
      ISSUE_CODES.INVALID_WIDTH,
      'width',
      `width는 ${STICKER_LIMITS.minWidth} 이상 ${STICKER_LIMITS.maxWidth} 이하의 유한수여야 합니다.`,
    );
  } else {
    width = input.width;
  }

  let height = null;
  if (
    typeof input.height !== 'number' ||
    !Number.isFinite(input.height) ||
    input.height < STICKER_LIMITS.minHeight ||
    input.height > STICKER_LIMITS.maxHeight
  ) {
    pushError(
      ISSUE_CODES.INVALID_HEIGHT,
      'height',
      `height는 ${STICKER_LIMITS.minHeight} 이상 ${STICKER_LIMITS.maxHeight} 이하의 유한수여야 합니다.`,
    );
  } else {
    height = input.height;
  }

  let rotation = 0;
  if (input.rotation !== undefined) {
    if (typeof input.rotation !== 'number' || !Number.isFinite(input.rotation)) {
      pushError(ISSUE_CODES.INVALID_ROTATION, 'rotation', 'rotation은 유한수여야 합니다.');
    } else {
      rotation = normalizeRotation(input.rotation);
    }
  }

  let opacity = 1;
  if (input.opacity !== undefined) {
    if (
      typeof input.opacity !== 'number' ||
      !Number.isFinite(input.opacity) ||
      input.opacity < STICKER_LIMITS.minOpacity ||
      input.opacity > STICKER_LIMITS.maxOpacity
    ) {
      pushError(ISSUE_CODES.INVALID_OPACITY, 'opacity', 'opacity는 0 이상 1 이하의 유한수여야 합니다.');
    } else {
      opacity = input.opacity;
    }
  }

  let zIndex = 0;
  if (input.zIndex !== undefined) {
    if (typeof input.zIndex !== 'number' || !Number.isInteger(input.zIndex)) {
      pushError(ISSUE_CODES.INVALID_Z_INDEX, 'zIndex', 'zIndex는 정수여야 합니다.');
    } else {
      zIndex = input.zIndex;
    }
  }

  let flipX = false;
  if (input.flipX !== undefined) {
    if (typeof input.flipX !== 'boolean') {
      pushError(ISSUE_CODES.INVALID_FLIP_X, 'flipX', 'flipX는 불리언이어야 합니다.');
    } else {
      flipX = input.flipX;
    }
  }

  let flipY = false;
  if (input.flipY !== undefined) {
    if (typeof input.flipY !== 'boolean') {
      pushError(ISSUE_CODES.INVALID_FLIP_Y, 'flipY', 'flipY는 불리언이어야 합니다.');
    } else {
      flipY = input.flipY;
    }
  }

  const timingReport = validateTiming(
    { startMs: input.startMs, endMs: input.endMs },
    {
      durationMs: ctx.durationMs,
      fps: ctx.fps,
      minDurationMs: ctx.minDurationMs,
    },
  );
  for (const issue of timingReport.errors) {
    pushError(issue.code, issue.field, issue.message);
  }
  for (const issue of timingReport.warnings) {
    pushWarning(issue.code, issue.field, issue.message);
  }

  const geometryValid = x !== null && y !== null && width !== null && height !== null;
  if (geometryValid) {
    const bounds = rotatedBounds({ x, y, width, height }, rotation);
    if (ctx.canvas !== undefined) {
      const canvasRect = { x: 0, y: 0, width: ctx.canvas.width, height: ctx.canvas.height };
      if (!rectContainsRect(canvasRect, bounds)) {
        pushWarning(ISSUE_CODES.STICKER_OUTSIDE_CANVAS, 'position', '스티커가 캔버스 경계를 벗어납니다.');
      }
    }
    if (ctx.safeArea !== undefined && !rectContainsRect(ctx.safeArea, bounds)) {
      pushWarning(ISSUE_CODES.OUTSIDE_SAFE_AREA, 'position', '스티커가 안전영역을 벗어납니다.');
    }
  }

  const ok = errors.length === 0;
  return {
    ok,
    errors,
    warnings,
    spec: ok
      ? {
          id,
          assetId,
          x,
          y,
          width,
          height,
          rotation,
          opacity,
          startMs: timingReport.timing.startMs,
          endMs: timingReport.timing.endMs,
          durationMs: timingReport.timing.durationMs,
          zIndex,
          flipX,
          flipY,
        }
      : null,
  };
}

/**
 * 스티커 배열을 검증·클램프·정렬해 배치 계획으로 만든다.
 * @param {{
 *   canvas:{width:number,height:number},
 *   durationMs:number,
 *   stickers:Array<object>,
 *   safeArea?:{x:number,y:number,width:number,height:number},
 *   safeAreaMargin?:number,
 *   fps?:number,
 *   minDurationMs?:number,
 *   clampToSafeArea?:boolean,
 *   clampTiming?:boolean
 * }} input
 */
export function buildStickerPlan(input) {
  if (!isPlainObject(input)) {
    throw new TypeError('buildStickerPlan 입력은 객체여야 합니다.');
  }
  const canvas = validateCanvas(input.canvas, 'canvas');
  const durationMs = assertPositiveNumber(input.durationMs, 'durationMs');
  if (!Array.isArray(input.stickers)) {
    throw new TypeError('stickers는 배열이어야 합니다.');
  }

  let fps;
  if (input.fps !== undefined) {
    fps = assertPositiveNumber(input.fps, 'fps');
  }

  let minDurationMs = 0;
  if (input.minDurationMs !== undefined) {
    minDurationMs = assertNonNegativeNumber(input.minDurationMs, 'minDurationMs');
  }

  let safeAreaMargin = 0;
  if (input.safeAreaMargin !== undefined) {
    safeAreaMargin = assertNonNegativeNumber(input.safeAreaMargin, 'safeAreaMargin');
  }

  const shouldClamp = input.clampToSafeArea === undefined ? true : input.clampToSafeArea;
  if (typeof shouldClamp !== 'boolean') {
    throw new TypeError('clampToSafeArea는 불리언이어야 합니다.');
  }

  const clampTiming = input.clampTiming === undefined ? false : input.clampTiming;
  if (typeof clampTiming !== 'boolean') {
    throw new TypeError('clampTiming은 불리언이어야 합니다.');
  }

  const safeArea = resolveSafeArea(canvas, input.safeArea ?? null, safeAreaMargin);

  const errors = [];
  const warnings = [];
  const planned = [];
  const seenIds = new Set();

  for (let index = 0; index < input.stickers.length; index += 1) {
    const raw = input.stickers[index];
    const rawId =
      isPlainObject(raw) && typeof raw.id === 'string' && raw.id.trim().length > 0
        ? raw.id.trim()
        : null;

    let candidate = raw;
    let timingClamped = false;
    if (clampTiming && isPlainObject(raw)) {
      const rawStart = raw.startMs === undefined ? 0 : raw.startMs;
      const rawEnd = raw.endMs === undefined ? durationMs : raw.endMs;
      if (
        typeof rawStart === 'number' &&
        Number.isFinite(rawStart) &&
        typeof rawEnd === 'number' &&
        Number.isFinite(rawEnd)
      ) {
        const clampedStart = Math.min(Math.max(rawStart, 0), durationMs);
        const clampedEnd = Math.min(Math.max(rawEnd, 0), durationMs);
        if (clampedStart !== rawStart || clampedEnd !== rawEnd) {
          timingClamped = true;
          candidate = { ...raw, startMs: clampedStart, endMs: clampedEnd };
        }
      }
    }

    const report = validateStickerSpec(candidate, {
      durationMs,
      fps,
      minDurationMs,
    });

    for (const issue of report.errors) {
      errors.push({ ...issue, stickerId: rawId, index });
    }
    for (const issue of report.warnings) {
      warnings.push({ ...issue, stickerId: rawId, index });
    }
    if (!report.ok) {
      continue;
    }

    const spec = report.spec;
    if (timingClamped) {
      warnings.push({
        code: ISSUE_CODES.TIMING_CLAMPED,
        field: 'timing',
        message: `표시 구간을 프로젝트 길이 ${durationMs}ms 안으로 잘랐습니다.`,
        stickerId: spec.id,
        index,
      });
    }

    if (seenIds.has(spec.id)) {
      errors.push({
        code: ISSUE_CODES.DUPLICATE_ID,
        field: 'id',
        message: `스티커 id가 중복되었습니다: ${spec.id}`,
        stickerId: spec.id,
        index,
      });
      continue;
    }
    seenIds.add(spec.id);

    let entry;
    if (shouldClamp) {
      const clamped = clampToSafeArea(spec, safeArea);
      entry = {
        ...spec,
        x: clamped.x,
        y: clamped.y,
        bounds: clamped.bounds,
        safeArea: clamped.safeArea,
        clamped: clamped.clamped,
        overflow: clamped.overflow,
        sourceIndex: index,
      };
      if (clamped.clamped) {
        warnings.push({
          code: ISSUE_CODES.CLAMPED_TO_SAFE_AREA,
          field: 'position',
          message: '스티커를 안전영역 안으로 이동했습니다.',
          stickerId: spec.id,
          index,
        });
      }
      if (clamped.overflow) {
        warnings.push({
          code: ISSUE_CODES.STICKER_BIGGER_THAN_SAFE_AREA,
          field: 'size',
          message: '스티커가 안전영역보다 커서 중앙에 배치했습니다.',
          stickerId: spec.id,
          index,
        });
      }
    } else {
      const bounds = rotatedBounds(spec, spec.rotation);
      entry = {
        ...spec,
        bounds,
        safeArea,
        clamped: false,
        overflow: false,
        sourceIndex: index,
      };
      if (!rectContainsRect(safeArea, bounds)) {
        warnings.push({
          code: ISSUE_CODES.OUTSIDE_SAFE_AREA,
          field: 'position',
          message: '스티커가 안전영역을 벗어납니다.',
          stickerId: spec.id,
          index,
        });
      }
    }

    const canvasRect = { x: 0, y: 0, width: canvas.width, height: canvas.height };
    if (!rectContainsRect(canvasRect, entry.bounds)) {
      warnings.push({
        code: ISSUE_CODES.STICKER_OUTSIDE_CANVAS,
        field: 'position',
        message: '스티커가 캔버스 경계를 벗어납니다.',
        stickerId: spec.id,
        index,
      });
    }

    planned.push(entry);
  }

  planned.sort((a, b) => {
    if (a.zIndex !== b.zIndex) return a.zIndex - b.zIndex;
    if (a.startMs !== b.startMs) return a.startMs - b.startMs;
    return a.sourceIndex - b.sourceIndex;
  });

  return {
    ok: errors.length === 0,
    canvas: { width: canvas.width, height: canvas.height },
    durationMs,
    fps: fps ?? null,
    safeArea,
    safeAreaMargin,
    stickers: planned,
    errors,
    warnings,
  };
}

/**
 * 밀리초를 프레임 인덱스로 변환한다(반올림).
 * @param {number} ms
 * @param {number} fps
 */
export function msToFrameIndex(ms, fps) {
  assertNonNegativeNumber(ms, 'ms');
  assertPositiveNumber(fps, 'fps');
  return Math.round((ms * fps) / 1000);
}

/**
 * 프레임 인덱스를 밀리초로 변환한다.
 * @param {number} frame
 * @param {number} fps
 */
export function frameToMs(frame, fps) {
  assertFiniteNumber(frame, 'frame');
  assertPositiveNumber(fps, 'fps');
  return round6((frame * 1000) / fps);
}

/**
 * 배치 계획을 렌더 오버레이 계획으로 매핑한다.
 * @param {object} plan buildStickerPlan 결과
 * @param {{fps?:number,atMs?:number}} [options]
 */
export function mapToRenderOverlays(plan, options = {}) {
  if (!isPlainObject(plan)) {
    throw new TypeError('plan은 객체여야 합니다.');
  }
  if (!isPlainObject(options)) {
    throw new TypeError('options는 객체여야 합니다.');
  }
  const canvas = validateCanvas(plan.canvas, 'plan.canvas');
  if (!Array.isArray(plan.stickers)) {
    throw new TypeError('plan.stickers는 배열이어야 합니다.');
  }

  const fps = options.fps !== undefined ? options.fps : plan.fps !== undefined && plan.fps !== null ? plan.fps : 30;
  assertPositiveNumber(fps, 'fps');

  let atMs;
  if (options.atMs !== undefined) {
    atMs = assertNonNegativeNumber(options.atMs, 'atMs');
  }

  const overlays = plan.stickers.map((sticker) => {
    if (!isPlainObject(sticker)) {
      throw new TypeError('plan.stickers의 각 항목은 객체여야 합니다.');
    }
    const x = assertFiniteNumber(sticker.x, 'sticker.x');
    const y = assertFiniteNumber(sticker.y, 'sticker.y');
    const width = assertPositiveNumber(sticker.width, 'sticker.width');
    const height = assertPositiveNumber(sticker.height, 'sticker.height');
    const rotationDeg = normalizeRotation(sticker.rotation === undefined ? 0 : sticker.rotation);
    const opacity = assertFiniteNumber(sticker.opacity === undefined ? 1 : sticker.opacity, 'sticker.opacity');
    const startMs = assertNonNegativeNumber(sticker.startMs, 'sticker.startMs');
    const endMs = assertNonNegativeNumber(sticker.endMs, 'sticker.endMs');
    const zIndex = sticker.zIndex === undefined ? 0 : sticker.zIndex;
    if (!Number.isInteger(zIndex)) {
      throw new RangeError('sticker.zIndex는 정수여야 합니다.');
    }

    const startFrame = msToFrameIndex(startMs, fps);
    let endFrame = msToFrameIndex(endMs, fps);
    if (endFrame <= startFrame) {
      endFrame = startFrame + 1;
    }

    const rect = {
      x: round6(x - width / 2),
      y: round6(y - height / 2),
      width,
      height,
    };
    const bounds = rotatedBounds({ x, y, width, height }, rotationDeg);

    return {
      id: sticker.id,
      assetId: sticker.assetId,
      kind: 'sticker',
      zIndex,
      startMs,
      endMs,
      durationMs: round6(endMs - startMs),
      startFrame,
      endFrame,
      center: { x, y },
      size: { width, height },
      rect,
      rotatedBounds: bounds,
      rotationDeg,
      opacity,
      flipX: Boolean(sticker.flipX),
      flipY: Boolean(sticker.flipY),
      transform: {
        anchor: 'center',
        x,
        y,
        width,
        height,
        rotationDeg,
        opacity,
        flipX: Boolean(sticker.flipX),
        flipY: Boolean(sticker.flipY),
      },
      normalized: {
        centerX: round6(x / canvas.width),
        centerY: round6(y / canvas.height),
        width: round6(width / canvas.width),
        height: round6(height / canvas.height),
      },
    };
  });

  const result = {
    canvas: { width: canvas.width, height: canvas.height },
    fps,
    durationMs: plan.durationMs,
    overlays,
  };

  if (atMs !== undefined) {
    result.atMs = atMs;
    result.activeOverlays = activeOverlaysAt(overlays, atMs);
  }

  return result;
}

/**
 * 특정 시점(ms)에 표시 중인 오버레이를 반환한다. 구간은 [startMs, endMs) 반열린 구간이다.
 * @param {Array<object>|{overlays:Array<object>}} planOrOverlays
 * @param {number} timeMs
 */
export function activeOverlaysAt(planOrOverlays, timeMs) {
  const overlays = Array.isArray(planOrOverlays)
    ? planOrOverlays
    : isPlainObject(planOrOverlays) && Array.isArray(planOrOverlays.overlays)
      ? planOrOverlays.overlays
      : null;
  if (overlays === null) {
    throw new TypeError('오버레이 배열 또는 overlays를 가진 객체가 필요합니다.');
  }
  assertNonNegativeNumber(timeMs, 'timeMs');

  return overlays
    .filter((overlay) => overlay.startMs <= timeMs && timeMs < overlay.endMs)
    .slice()
    .sort((a, b) => {
      if (a.zIndex !== b.zIndex) return a.zIndex - b.zIndex;
      return a.startMs - b.startMs;
    });
}
