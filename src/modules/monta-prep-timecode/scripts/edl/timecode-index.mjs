// Public API for the extended Montacut EDL timecode / drop-frame checker.
// Existing EDL exports (scripts/edl/index.mjs) continue to work unchanged because
// timecode.mjs keeps the original parse/format/framesPerDay API.

export {
  FPS_CATALOG,
  SUPPORTED_FPS_LABELS,
  FpsError,
  normalizeFps,
  fpsToNumber,
  fpsEquals,
  supportsDropFrame,
  dropFramesPerMinute,
  describeFps,
} from './fps.mjs';

export {
  TimecodeError,
  resolveTimecodeRate,
  framesPerDay,
  validateTimecode,
  parseTimecode,
  timecodeToFrames,
  framesToTimecode,
  formatTimecode,
  frameToSeconds,
  secondsToFrame,
  framesToDurationMs,
  timecodeToSeconds,
  isValidTimecode,
} from './timecode.mjs';

export {
  MappingError,
  MAPPING_STRATEGIES,
  computeTimelineFrameCount,
  buildFrameMapping,
} from './mapping.mjs';

export {
  AudioAlignmentError,
  computeAudioAlignment,
} from './audio.mjs';

export {
  PolicyError,
  DEFAULT_POLICY,
  normalizePolicy,
} from './policy.mjs';

export {
  AnalyzerInputError,
  analyzeTimeline,
} from './analyzer.mjs';

export { statusLabel, renderMarkdown } from './report.mjs';
