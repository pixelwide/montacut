// Barrel exports for the frame-step / timecode-jump UI module.
// Export names are intentionally prefixed/unique to avoid collisions with the
// host timelineMath exports (`formatTimecode`, `fpsToFloat`, `snapFrame`).

export {
  FRAME_STEP_ERROR_CODES,
  FrameStepTimecodeError,
  isFrameStepTimecodeError,
} from './errors.mjs';

export {
  normalizeProjectFps,
  projectFpsToFloat,
  projectNominalFps,
  frameToSeconds,
  snapFrameBoundary,
  snapSecondsToFrame,
  clampFrameToRange,
} from './fps.mjs';

export {
  formatFrameTimecode,
  parseFrameTimecode,
  tryParseFrameTimecode,
} from './timecode.mjs';

export {
  PLATFORM_DEV_BASELINE,
  MAC_ONLY_FEATURES,
  PLATFORM_PROFILES,
  PLATFORM_BOUNDARY,
  getPlatformProfile,
  listMacOnlyFeatures,
  resolveArrowAction,
  createKeyBindingResolver,
} from './platform.mjs';

export {
  FRAME_STEP_VERSION,
  FRAME_STEP_SIZES,
  createPlayheadState,
  validatePlayheadState,
  setPlayback,
  togglePlayback,
  stepPlayheadFrames,
  seekPlayheadFrame,
  seekPlayheadSeconds,
  jumpPlayheadToTimecode,
  setTimecodeInput,
  submitTimecodeInput,
  handleArrowKey,
  deriveTransportEffects,
  serializePlayheadState,
  deserializePlayheadState,
} from './state.mjs';
