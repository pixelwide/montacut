import { ImportCtaError } from './errors.mjs';

export const DROP_ROLES = Object.freeze({
  IMPORT_DROPZONE: 'import-dropzone',
  PREVIEW: 'preview',
  TIMELINE: 'timeline',
  PLAY_BUTTON: 'play-button',
  NONE: 'none',
});

/**
 * 드롭 대상 판정 계약.
 * 어떤 영역에 파일을 놓아도 `startsPlayback`은 항상 false다.
 * 드롭은 가져오기(import)로만 해석하며 재생 토글은 별도 클릭 핸들러가 담당한다.
 */
export const DROP_TARGET_RULES = Object.freeze({
  'import-dropzone': Object.freeze({
    acceptsFiles: true,
    action: 'import',
    highlight: true,
    startsPlayback: false,
  }),
  preview: Object.freeze({
    acceptsFiles: true,
    action: 'import',
    highlight: true,
    startsPlayback: false,
  }),
  timeline: Object.freeze({
    acceptsFiles: true,
    action: 'import',
    highlight: true,
    startsPlayback: false,
  }),
  'play-button': Object.freeze({
    acceptsFiles: true,
    action: 'import',
    highlight: true,
    startsPlayback: false,
  }),
});

export const DROP_TARGET_NONE = Object.freeze({
  targetId: null,
  role: DROP_ROLES.NONE,
  acceptsFiles: false,
  action: 'none',
  highlight: false,
  startsPlayback: false,
});

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;

function validatePoint(point) {
  if (!isObject(point) || !isFiniteNumber(point.x) || !isFiniteNumber(point.y)) {
    throw new ImportCtaError('INVALID_INPUT', 'point must be { x, y } with finite numbers');
  }
}

function validateRegion(region, seenIds) {
  if (!isObject(region)) {
    throw new ImportCtaError('INVALID_INPUT', 'drop region must be an object');
  }
  if (!isNonEmptyString(region.id)) {
    throw new ImportCtaError('INVALID_INPUT', 'drop region id must be a non-empty string');
  }
  if (seenIds.has(region.id)) {
    throw new ImportCtaError('INVALID_INPUT', `duplicate drop region id: ${region.id}`, {
      targetId: region.id,
    });
  }
  seenIds.add(region.id);
  if (!Object.prototype.hasOwnProperty.call(DROP_TARGET_RULES, region.role)) {
    throw new ImportCtaError('INVALID_INPUT', `unknown drop region role: ${String(region.role)}`, {
      targetId: region.id,
    });
  }
  const rect = region.rect;
  if (
    !isObject(rect) ||
    !isFiniteNumber(rect.x) ||
    !isFiniteNumber(rect.y) ||
    !isFiniteNumber(rect.width) ||
    !isFiniteNumber(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    throw new ImportCtaError('INVALID_INPUT', 'drop region rect must have positive finite size', {
      targetId: region.id,
    });
  }
}

function pointInRect(point, rect) {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

/**
 * 포인터 좌표로 드롭 대상을 명시적으로 판정한다.
 * regions는 뒤에 있을수록 위(z-order 상위)이며, 겹치면 마지막에 일치한 영역이 이긴다.
 */
export function resolveDropTarget(point, regions) {
  validatePoint(point);
  if (!Array.isArray(regions)) {
    throw new ImportCtaError('INVALID_INPUT', 'regions must be an array');
  }
  const seenIds = new Set();
  let matched = null;
  for (const region of regions) {
    validateRegion(region, seenIds);
    if (pointInRect(point, region.rect)) matched = region;
  }
  if (!matched) return { ...DROP_TARGET_NONE };

  const rule = DROP_TARGET_RULES[matched.role];
  return {
    targetId: matched.id,
    role: matched.role,
    acceptsFiles: rule.acceptsFiles,
    action: rule.action,
    highlight: rule.highlight,
    startsPlayback: rule.startsPlayback,
  };
}
