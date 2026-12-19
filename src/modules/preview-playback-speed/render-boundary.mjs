// Explicit boundary: preview playback speed NEVER affects render/export output.
// The host render plan keeps owning clip speed, timeline duration and audio mix.

import { PREVIEW_SPEED_ERROR_CODES as CODE, PreviewSpeedError } from './errors.mjs';

export const PREVIEW_SPEED_RENDER_BOUNDARY = Object.freeze({
  scope: 'preview',
  affectsRenderOutput: false,
  previewOnlyFields: Object.freeze(['speed', 'pitchPreserved']),
  renderSpeedSource: 'clip-speed-and-timeline',
  encoderOwner: 'host',
  note: '미리보기 재생 속도는 미리보기 전용이며 MP4 렌더 출력(클립 속도·타임라인 길이·오디오 믹스)에 영향을 주지 않는다.',
});

export function isPreviewSpeedRenderAffecting() {
  return PREVIEW_SPEED_RENDER_BOUNDARY.affectsRenderOutput;
}

// Build the render-facing handoff. Preview speed and pitch flag are intentionally
// omitted so two states differing only in preview speed produce identical output.
export function createRenderHandoff(state) {
  if (!state || typeof state !== 'object') {
    throw new PreviewSpeedError(CODE.INVALID_RENDER_STATE, 'state must be an object');
  }
  const { timelineFrames, fps } = state;
  if (!Number.isSafeInteger(timelineFrames) || timelineFrames < 1) {
    throw new PreviewSpeedError(CODE.INVALID_RENDER_STATE, 'timelineFrames must be an integer >= 1');
  }
  if (typeof fps !== 'number' || !Number.isFinite(fps) || !(fps > 0)) {
    throw new PreviewSpeedError(CODE.INVALID_RENDER_STATE, 'fps must be a finite number > 0');
  }
  return Object.freeze({
    timelineFrames,
    fps,
    speedSource: PREVIEW_SPEED_RENDER_BOUNDARY.renderSpeedSource,
    previewSpeedApplied: false,
    affectsRenderOutput: false,
  });
}
