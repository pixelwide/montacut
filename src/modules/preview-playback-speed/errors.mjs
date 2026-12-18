// Shared error contract for the preview playback speed UI model.
// DOM-free, platform-free ESM.

export const PREVIEW_SPEED_ERROR_CODES = Object.freeze({
  INVALID_STATE: 'INVALID_STATE',
  INVALID_SPEED: 'INVALID_SPEED',
  INVALID_DIRECTION: 'INVALID_DIRECTION',
  INVALID_POSITION: 'INVALID_POSITION',
  INVALID_FPS: 'INVALID_FPS',
  INVALID_TIMELINE: 'INVALID_TIMELINE',
  INVALID_PLAYING_FLAG: 'INVALID_PLAYING_FLAG',
  INVALID_PITCH_FLAG: 'INVALID_PITCH_FLAG',
  INVALID_SERIALIZATION: 'INVALID_SERIALIZATION',
  UNSUPPORTED_VERSION: 'UNSUPPORTED_VERSION',
  INVALID_PLATFORM: 'INVALID_PLATFORM',
  INVALID_KEY_EVENT: 'INVALID_KEY_EVENT',
  INVALID_RENDER_STATE: 'INVALID_RENDER_STATE',
});

export class PreviewSpeedError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'PreviewSpeedError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export function isPreviewSpeedError(value) {
  return value instanceof PreviewSpeedError;
}
