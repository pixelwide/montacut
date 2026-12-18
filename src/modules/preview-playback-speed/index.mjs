// Barrel exports for the preview playback speed UI module.
// Export names are intentionally prefixed/unique to avoid collisions with host exports.

export {
  PREVIEW_SPEED_ERROR_CODES,
  PreviewSpeedError,
  isPreviewSpeedError,
} from './errors.mjs';

export {
  PREVIEW_SPEED_STEPS,
  PREVIEW_SPEED_DEFAULT,
  isPreviewSpeed,
  normalizeSpeed,
  formatSpeedLabel,
  isDefaultPreviewSpeed,
  speedToPlaybackRate,
  normalizeCycleDirection,
  speedIndex,
  cycleSpeed,
} from './speeds.mjs';

export {
  PLATFORM_DEV_BASELINE,
  MAC_ONLY_FEATURES,
  PLATFORM_PROFILES,
  PLATFORM_BOUNDARY,
  getPlatformProfile,
  listMacOnlyFeatures,
  resolveSpeedShortcut,
  createSpeedKeyResolver,
} from './platform.mjs';

export {
  PREVIEW_SPEED_RENDER_BOUNDARY,
  isPreviewSpeedRenderAffecting,
  createRenderHandoff,
} from './render-boundary.mjs';

export {
  PREVIEW_SPEED_SCHEMA_VERSION,
  PREVIEW_SPEED_STATE_VERSION,
  validatePreviewSpeedState,
  createPreviewSpeedState,
  setPreviewSpeed,
  cyclePreviewSpeed,
  changePreviewSpeed,
  setPreviewPitchPreserved,
  setPreviewPlaying,
  seekPreviewPosition,
  handlePreviewSpeedShortcut,
  getPreviewSpeedUiModel,
  serializePreviewSpeedState,
  deserializePreviewSpeedState,
} from './state.mjs';
