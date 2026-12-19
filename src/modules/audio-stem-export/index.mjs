// MontaCut audio stem export UI prep — public barrel.
// All exports are prefixed (StemExport / STEM_EXPORT_ / stemExport) to avoid collisions.

export {
  STEM_EXPORT_BLOCK_CODES,
  STEM_EXPORT_COLLISION_POLICIES,
  STEM_EXPORT_COLLISION_REASONS,
  STEM_EXPORT_COLLISION_STATUSES,
  STEM_EXPORT_DEFAULT_FILENAME_RULE,
  STEM_EXPORT_DEFAULT_FILENAME_TEMPLATE,
  STEM_EXPORT_DEFAULT_GROUPS,
  STEM_EXPORT_DEFAULT_OUTPUT_DIR,
  STEM_EXPORT_DEFAULT_TIMING,
  STEM_EXPORT_ERROR_CODES,
  STEM_EXPORT_FILENAME_TOKENS,
  STEM_EXPORT_FORMAT_EXTENSIONS,
  STEM_EXPORT_FORMATS,
  STEM_EXPORT_LIMITS,
  STEM_EXPORT_MCP_TOOL,
  STEM_EXPORT_MODULE_ID,
  STEM_EXPORT_ROLE_LIST,
  STEM_EXPORT_ROLE_META,
  STEM_EXPORT_ROLES,
  STEM_EXPORT_SCHEMA,
  STEM_EXPORT_UI_ICONS,
  STEM_EXPORT_UNICODE_FORMS,
  STEM_EXPORT_VERSION,
  STEM_EXPORT_WARNING_CODES,
} from "./constants.mjs";

export { StemExportError, failStemExport, isStemExportError } from "./errors.mjs";

export {
  STEM_EXPORT_MAC_ONLY,
  STEM_EXPORT_PATH_STYLES,
  STEM_EXPORT_PLATFORM,
  createStemExportPathAdapter,
  getStemExportPlatformInfo,
  normalizeStemExportPath,
} from "./platform.mjs";

export {
  normalizeStemExportFilenameRule,
  renderStemExportBaseFilename,
  renderStemExportFilename,
  resolveStemExportFilenames,
  sanitizeStemExportSegment,
  stemExportFilenameKey,
  validateStemExportFilenameRule,
  validateStemExportFilenameTemplate,
} from "./filename.mjs";

export {
  addStemExportTrack,
  applyStemExportRecipe,
  assignStemExportTrack,
  assertStemExportState,
  canUndoStemExport,
  clearStemExportUndo,
  createStemExportState,
  defineStemExportGroup,
  deserializeStemExportState,
  executeStemExportCommand,
  normalizeStemExportLoudness,
  removeStemExportGroup,
  removeStemExportTrack,
  restoreStemExportSnapshot,
  serializeStemExportState,
  setStemExportExistingFiles,
  setStemExportFilenameRule,
  setStemExportFormat,
  setStemExportGroupMix,
  setStemExportGroupMuted,
  setStemExportGroupSolo,
  setStemExportLoudness,
  setStemExportOutputDir,
  setStemExportProjectName,
  setStemExportTimelineDuration,
  setStemExportTiming,
  setStemExportTrackGroups,
  takeStemExportSnapshot,
  unassignStemExportTrack,
  undoStemExportState,
  updateStemExportGroup,
  updateStemExportTrack,
} from "./state.mjs";

export {
  analyzeStemExportAssignments,
  buildStemExportPlan,
  createStemExportLoudnessHandoff,
  getStemExportUi,
  toStemExportQueueItems,
} from "./plan.mjs";

export {
  STEM_EXPORT_COMMAND_TYPES,
  STEM_EXPORT_OPERATIONS,
  describeStemExportOperations,
  runStemExportRecipe,
} from "./recipe.mjs";
