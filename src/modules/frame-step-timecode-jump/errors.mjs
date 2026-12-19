// Shared error contract for the frame-step / timecode-jump UI model.
// DOM-free, platform-free ESM.

export const FRAME_STEP_ERROR_CODES = Object.freeze({
  INVALID_FPS: 'INVALID_FPS',
  INVALID_DURATION: 'INVALID_DURATION',
  INVALID_FRAME: 'INVALID_FRAME',
  INVALID_STEP: 'INVALID_STEP',
  INVALID_DIRECTION: 'INVALID_DIRECTION',
  INVALID_SNAP_MODE: 'INVALID_SNAP_MODE',
  INVALID_STATE: 'INVALID_STATE',
  INVALID_INPUT: 'INVALID_INPUT',
  INVALID_SERIALIZATION: 'INVALID_SERIALIZATION',
  INVALID_PLATFORM: 'INVALID_PLATFORM',
  INVALID_BINDINGS: 'INVALID_BINDINGS',
  TIMECODE_EMPTY: 'TIMECODE_EMPTY',
  TIMECODE_FORMAT: 'TIMECODE_FORMAT',
  TIMECODE_RANGE: 'TIMECODE_RANGE',
  TIMECODE_FRAME_RANGE: 'TIMECODE_FRAME_RANGE',
});

export class FrameStepTimecodeError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'FrameStepTimecodeError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export function isFrameStepTimecodeError(value) {
  return value instanceof FrameStepTimecodeError;
}
