// Preview speed ladder and pure helpers.
// Only the fixed 4-step preview ladder is supported: 0.5x / 1x / 1.5x / 2x.
// This is preview-only; clip speed and timeline duration stay owned by the host.

import { PREVIEW_SPEED_ERROR_CODES as CODE, PreviewSpeedError } from './errors.mjs';

export const PREVIEW_SPEED_STEPS = Object.freeze([0.5, 1, 1.5, 2]);
export const PREVIEW_SPEED_DEFAULT = 1;

export function isPreviewSpeed(value) {
  return typeof value === 'number' && PREVIEW_SPEED_STEPS.includes(value);
}

export function normalizeSpeed(value) {
  if (!isPreviewSpeed(value)) {
    throw new PreviewSpeedError(
      CODE.INVALID_SPEED,
      `speed must be one of ${PREVIEW_SPEED_STEPS.join(', ')}, got ${String(value)}`,
    );
  }
  return value;
}

export function formatSpeedLabel(speed) {
  return `${normalizeSpeed(speed)}×`;
}

export function isDefaultPreviewSpeed(speed) {
  return normalizeSpeed(speed) === PREVIEW_SPEED_DEFAULT;
}

// Host players (e.g. controlPlayback({ rate })) take the preview speed directly
// as a positive playback rate. The render path must NOT read this value.
export function speedToPlaybackRate(speed) {
  return normalizeSpeed(speed);
}

export function normalizeCycleDirection(direction) {
  if (direction === 'up' || direction === 'next' || direction === 1) return 1;
  if (direction === 'down' || direction === 'prev' || direction === -1) return -1;
  throw new PreviewSpeedError(
    CODE.INVALID_DIRECTION,
    `direction must be up|down|next|prev (or +1|-1), got ${String(direction)}`,
  );
}

export function speedIndex(speed) {
  return PREVIEW_SPEED_STEPS.indexOf(normalizeSpeed(speed));
}

// Wrap-around cycling over the 4-step ladder (0.5 -> 1 -> 1.5 -> 2 -> 0.5).
export function cycleSpeed(speed, direction) {
  const idx = speedIndex(speed);
  const delta = normalizeCycleDirection(direction);
  const len = PREVIEW_SPEED_STEPS.length;
  const next = (((idx + delta) % len) + len) % len;
  return PREVIEW_SPEED_STEPS[next];
}
