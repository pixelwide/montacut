// MontaCut audio stem export UI prep: shared constants (pure ESM, no DOM/Node APIs).
// Roles follow the timeline audio role split: dialogue / music / effects.

export const STEM_EXPORT_VERSION = 1;
export const STEM_EXPORT_SCHEMA = "monta.audioStemExport.v1";
export const STEM_EXPORT_MODULE_ID = "audio-stem-export-ui";
export const STEM_EXPORT_MCP_TOOL = "monta_audio_stem_export";

export const STEM_EXPORT_ROLES = Object.freeze({
  DIALOGUE: "dialogue",
  MUSIC: "music",
  EFFECTS: "effects",
});

export const STEM_EXPORT_ROLE_LIST = Object.freeze([
  STEM_EXPORT_ROLES.DIALOGUE,
  STEM_EXPORT_ROLES.MUSIC,
  STEM_EXPORT_ROLES.EFFECTS,
]);

export const STEM_EXPORT_ROLE_META = Object.freeze({
  dialogue: Object.freeze({
    label: "대사",
    slug: "dialogue",
    icon: "mic",
    color: "#3b82f6",
  }),
  music: Object.freeze({
    label: "음악",
    slug: "music",
    icon: "music",
    color: "#8b5cf6",
  }),
  effects: Object.freeze({
    label: "효과음",
    slug: "effects",
    icon: "sparkles",
    color: "#f59e0b",
  }),
});

function defaultGroup(id) {
  const meta = STEM_EXPORT_ROLE_META[id];
  return Object.freeze({
    id,
    role: id,
    name: meta.label,
    icon: meta.icon,
    color: meta.color,
    muted: false,
    solo: false,
    inheritVolume: true,
    inheritPan: true,
    volumeDb: 0,
    pan: 0,
    trackIds: Object.freeze([]),
  });
}

export const STEM_EXPORT_DEFAULT_GROUPS = Object.freeze([
  defaultGroup(STEM_EXPORT_ROLES.DIALOGUE),
  defaultGroup(STEM_EXPORT_ROLES.MUSIC),
  defaultGroup(STEM_EXPORT_ROLES.EFFECTS),
]);

export const STEM_EXPORT_FORMATS = Object.freeze(["wav", "mp3"]);
export const STEM_EXPORT_FORMAT_EXTENSIONS = Object.freeze({
  wav: ".wav",
  mp3: ".mp3",
});

export const STEM_EXPORT_COLLISION_POLICIES = Object.freeze([
  "suffix",
  "overwrite",
  "cancel",
]);

export const STEM_EXPORT_UNICODE_FORMS = Object.freeze(["NFC", "NFD"]);

export const STEM_EXPORT_DEFAULT_TIMING = Object.freeze({
  startOffsetMs: 0,
  tailMs: 0,
});

export const STEM_EXPORT_DEFAULT_FILENAME_TEMPLATE = "{project}_{group}";

export const STEM_EXPORT_DEFAULT_FILENAME_RULE = Object.freeze({
  template: STEM_EXPORT_DEFAULT_FILENAME_TEMPLATE,
  collisionPolicy: "suffix",
  suffixSeparator: "-",
  suffixStart: 2,
  maxSuffix: 9999,
  caseSensitive: false,
  unicodeForm: "NFC",
  maxFilenameLength: 120,
});

export const STEM_EXPORT_DEFAULT_OUTPUT_DIR = "~/Movies/MontaCut/Stems";

export const STEM_EXPORT_LIMITS = Object.freeze({
  startOffsetMs: Object.freeze({ min: -60000, max: 600000 }),
  tailMs: Object.freeze({ min: 0, max: 60000 }),
  volumeDb: Object.freeze({ min: -60, max: 24 }),
  pan: Object.freeze({ min: -1, max: 1 }),
  maxFilenameLength: Object.freeze({ min: 8, max: 240 }),
  maxSuffix: Object.freeze({ min: 1, max: 99999 }),
  loudnessLufs: Object.freeze({ min: -60, max: 0 }),
  loudnessTruePeak: Object.freeze({ min: -20, max: 0 }),
});

export const STEM_EXPORT_ERROR_CODES = Object.freeze({
  INVALID_STATE: "INVALID_STATE",
  UNSUPPORTED_VERSION: "UNSUPPORTED_VERSION",
  INVALID_GROUP: "INVALID_GROUP",
  INVALID_GROUP_PATCH: "INVALID_GROUP_PATCH",
  DUPLICATE_GROUP_ID: "DUPLICATE_GROUP_ID",
  GROUP_NOT_FOUND: "GROUP_NOT_FOUND",
  UNKNOWN_ROLE: "UNKNOWN_ROLE",
  INVALID_TRACK: "INVALID_TRACK",
  INVALID_TRACK_PATCH: "INVALID_TRACK_PATCH",
  DUPLICATE_TRACK_ID: "DUPLICATE_TRACK_ID",
  TRACK_NOT_FOUND: "TRACK_NOT_FOUND",
  INVALID_ASSIGNMENT: "INVALID_ASSIGNMENT",
  INVALID_TIMING: "INVALID_TIMING",
  INVALID_FILENAME_RULE: "INVALID_FILENAME_RULE",
  INVALID_FORMAT: "INVALID_FORMAT",
  INVALID_LOUDNESS: "INVALID_LOUDNESS",
  INVALID_COMMAND: "INVALID_COMMAND",
  INVALID_RECIPE: "INVALID_RECIPE",
  INVALID_ACTION: "INVALID_ACTION",
  INVALID_SNAPSHOT: "INVALID_SNAPSHOT",
  NO_UNDO: "NO_UNDO",
});

export const STEM_EXPORT_WARNING_CODES = Object.freeze({
  DUPLICATE_ASSIGNMENT: "DUPLICATE_ASSIGNMENT",
  UNASSIGNED_TRACK: "UNASSIGNED_TRACK",
  EMPTY_GROUP: "EMPTY_GROUP",
  FILENAME_RENUMBERED: "FILENAME_RENUMBERED",
  FILENAME_OVERWRITE: "FILENAME_OVERWRITE",
  TRACK_MUTED: "TRACK_MUTED",
  TRACK_EXPORT_DISABLED: "TRACK_EXPORT_DISABLED",
});

export const STEM_EXPORT_BLOCK_CODES = Object.freeze({
  GROUP_MUTED: "GROUP_MUTED",
  NOT_SOLO: "NOT_SOLO",
  NO_TRACKS: "NO_TRACKS",
  NO_AUDIBLE_TRACKS: "NO_AUDIBLE_TRACKS",
  FILENAME_COLLISION: "FILENAME_COLLISION",
});

export const STEM_EXPORT_COLLISION_STATUSES = Object.freeze({
  OK: "ok",
  RENUMBERED: "renumbered",
  OVERWRITE: "overwrite",
  CANCELLED: "cancelled",
  ERROR: "error",
  SKIPPED: "skipped",
});

export const STEM_EXPORT_COLLISION_REASONS = Object.freeze({
  EXISTS: "EXISTS",
  BATCH_DUPLICATE: "BATCH_DUPLICATE",
  SUFFIX_LIMIT: "SUFFIX_LIMIT",
});

export const STEM_EXPORT_FILENAME_TOKENS = Object.freeze([
  "project",
  "role",
  "group",
  "name",
  "index",
]);

// Icon-first UI contract (labels are short fallbacks only).
export const STEM_EXPORT_UI_ICONS = Object.freeze({
  module: "layers",
  groupFallback: "audio-lines",
  track: "audio-lines",
  exportAction: "download",
  undoAction: "undo-2",
  mute: "volume-x",
  unmute: "volume-2",
  solo: "headphones",
  mix: "sliders-horizontal",
  assign: "list-plus",
  ready: "check-circle",
  blocked: "alert-triangle",
  skipped: "minus-circle",
  warning: "alert-triangle",
  collision: "copy",
  filename: "file-audio",
  folder: "folder",
  clock: "clock",
});
