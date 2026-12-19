// Pure state model, transitions, undo snapshots, serialization and AI/MCP command boundary.
// No DOM, no I/O, no timers. Inputs are never mutated; outputs are frozen.

import {
  STEM_EXPORT_COLLISION_POLICIES,
  STEM_EXPORT_DEFAULT_FILENAME_RULE,
  STEM_EXPORT_DEFAULT_GROUPS,
  STEM_EXPORT_DEFAULT_OUTPUT_DIR,
  STEM_EXPORT_DEFAULT_TIMING,
  STEM_EXPORT_ERROR_CODES,
  STEM_EXPORT_FORMATS,
  STEM_EXPORT_LIMITS,
  STEM_EXPORT_MODULE_ID,
  STEM_EXPORT_ROLE_LIST,
  STEM_EXPORT_ROLE_META,
  STEM_EXPORT_ROLES,
  STEM_EXPORT_SCHEMA,
  STEM_EXPORT_VERSION,
} from "./constants.mjs";
import { failStemExport } from "./errors.mjs";
import {
  normalizeStemExportFilenameRule,
} from "./filename.mjs";
import { normalizeStemExportPath } from "./platform.mjs";

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function clone(value) {
  if (Array.isArray(value)) return value.map(clone);
  if (isPlainObject(value)) {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = clone(item);
    return out;
  }
  return value;
}

function deepFreeze(value) {
  if (value === null || typeof value !== "object") return value;
  if (Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

function sameJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function requireNonEmptyString(value, label) {
  if (typeof value !== "string") throw new TypeError(`${label} must be a string`);
  const trimmed = value.trim();
  if (trimmed === "") throw new RangeError(`${label} must be a non-empty string`);
  return trimmed;
}

function requireBoolean(value, label) {
  if (typeof value !== "boolean") throw new TypeError(`${label} must be a boolean`);
  return value;
}

function requireFiniteNumber(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number`);
  }
  return value;
}

function requireRange(value, label, limit) {
  requireFiniteNumber(value, label);
  if (value < limit.min || value > limit.max) {
    throw new RangeError(`${label} must be within [${limit.min}, ${limit.max}]`);
  }
  return value;
}

function requireStringArray(value, label) {
  if (!Array.isArray(value)) throw new TypeError(`${label} must be an array`);
  return value.map((item, index) => requireNonEmptyString(item, `${label}[${index}]`));
}

function normalizeGroupInput(input, base = null) {
  if (!isPlainObject(input)) throw new TypeError("group must be an object");
  const merged = base ? { ...base, ...input } : input;
  const id = requireNonEmptyString(merged.id, "group.id");
  if (/[\\/\u0000-\u001f\u007f]/.test(id)) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.INVALID_GROUP,
      `group.id must not contain path separators or control characters: ${id}`,
      { id },
    );
  }
  const role = merged.role ?? (STEM_EXPORT_ROLE_LIST.includes(id) ? id : undefined);
  if (!STEM_EXPORT_ROLE_LIST.includes(role)) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.UNKNOWN_ROLE,
      `group.role must be one of ${STEM_EXPORT_ROLE_LIST.join(", ")}`,
      { id, role },
    );
  }
  const meta = STEM_EXPORT_ROLE_META[role];
  const name = requireNonEmptyString(merged.name ?? meta.label, "group.name");
  const icon = requireNonEmptyString(merged.icon ?? meta.icon, "group.icon");
  const color = requireNonEmptyString(merged.color ?? meta.color, "group.color");
  const muted = requireBoolean(merged.muted ?? false, "group.muted");
  const solo = requireBoolean(merged.solo ?? false, "group.solo");
  const inheritVolume = requireBoolean(merged.inheritVolume ?? true, "group.inheritVolume");
  const inheritPan = requireBoolean(merged.inheritPan ?? true, "group.inheritPan");
  const volumeDb = requireRange(
    merged.volumeDb ?? 0,
    "group.volumeDb",
    STEM_EXPORT_LIMITS.volumeDb,
  );
  const pan = requireRange(merged.pan ?? 0, "group.pan", STEM_EXPORT_LIMITS.pan);
  const rawTrackIds = merged.trackIds ?? [];
  const trackIds = [];
  const seenTrackIds = new Set();
  for (const [index, rawTrackId] of requireStringArray(rawTrackIds, "group.trackIds").entries()) {
    if (seenTrackIds.has(rawTrackId)) continue;
    seenTrackIds.add(rawTrackId);
    trackIds.push(rawTrackId);
    void index;
  }
  return {
    id,
    role,
    name,
    icon,
    color,
    muted,
    solo,
    inheritVolume,
    inheritPan,
    volumeDb,
    pan,
    trackIds,
  };
}

function normalizeTrackInput(input, base = null) {
  if (!isPlainObject(input)) throw new TypeError("track must be an object");
  const merged = base ? { ...base, ...input } : input;
  const rawId = merged.id ?? merged.track_id;
  const id = requireNonEmptyString(rawId, "track.id");
  const name = requireNonEmptyString(merged.name ?? id, "track.name");
  const volumeDb = requireRange(
    merged.volumeDb ?? 0,
    "track.volumeDb",
    STEM_EXPORT_LIMITS.volumeDb,
  );
  const pan = requireRange(merged.pan ?? 0, "track.pan", STEM_EXPORT_LIMITS.pan);
  const muted = requireBoolean(merged.muted ?? false, "track.muted");
  const exportEnabled = requireBoolean(
    merged.exportEnabled ?? merged.export_enabled ?? true,
    "track.exportEnabled",
  );
  return { id, name, volumeDb, pan, muted, exportEnabled };
}

function normalizeTimingInput(input = {}, base = STEM_EXPORT_DEFAULT_TIMING) {
  if (!isPlainObject(input)) throw new TypeError("timing must be an object");
  const merged = { ...base, ...input };
  const startOffsetMs = requireRange(
    merged.startOffsetMs,
    "timing.startOffsetMs",
    STEM_EXPORT_LIMITS.startOffsetMs,
  );
  const tailMs = requireRange(merged.tailMs, "timing.tailMs", STEM_EXPORT_LIMITS.tailMs);
  return { startOffsetMs, tailMs };
}

function normalizeExistingFiles(input = []) {
  if (!Array.isArray(input)) throw new TypeError("existingFiles must be an array");
  const out = [];
  const seen = new Set();
  for (const [index, item] of input.entries()) {
    const value = requireNonEmptyString(item, `existingFiles[${index}]`);
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

export function normalizeStemExportLoudness(input) {
  if (input === null || input === undefined) return null;
  if (!isPlainObject(input)) throw new TypeError("loudness must be an object or null");
  const preset =
    input.preset === undefined || input.preset === null
      ? null
      : requireNonEmptyString(input.preset, "loudness.preset");
  let target = null;
  if (input.target !== undefined && input.target !== null) {
    if (!isPlainObject(input.target)) throw new TypeError("loudness.target must be an object");
    const lufs =
      input.target.lufs === undefined || input.target.lufs === null
        ? null
        : requireRange(input.target.lufs, "loudness.target.lufs", STEM_EXPORT_LIMITS.loudnessLufs);
    const truePeakCeiling =
      input.target.truePeakCeiling === undefined || input.target.truePeakCeiling === null
        ? null
        : requireRange(
            input.target.truePeakCeiling,
            "loudness.target.truePeakCeiling",
            STEM_EXPORT_LIMITS.loudnessTruePeak,
          );
    if (lufs === null && truePeakCeiling === null) {
      failStemExport(
        STEM_EXPORT_ERROR_CODES.INVALID_LOUDNESS,
        "loudness.target must include lufs or truePeakCeiling",
      );
    }
    target = { lufs, truePeakCeiling };
  }
  if (preset === null && target === null) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.INVALID_LOUDNESS,
      "loudness must include preset or target",
    );
  }
  const scope =
    input.scope === undefined || input.scope === null
      ? "track"
      : requireNonEmptyString(input.scope, "loudness.scope");
  return { preset, target, scope };
}

function normalizeSnapshot(snapshot) {
  if (!isPlainObject(snapshot)) {
    failStemExport(STEM_EXPORT_ERROR_CODES.INVALID_SNAPSHOT, "snapshot must be an object");
  }
  if (snapshot.snapshotVersion !== 1) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.INVALID_SNAPSHOT,
      `unsupported snapshotVersion: ${String(snapshot.snapshotVersion)}`,
      { snapshotVersion: snapshot.snapshotVersion },
    );
  }
  if (!isPlainObject(snapshot.state)) {
    failStemExport(STEM_EXPORT_ERROR_CODES.INVALID_SNAPSHOT, "snapshot.state must be an object");
  }
  const state = normalizeStateData(snapshot.state, { allowUndo: false });
  return deepFreeze({
    snapshotVersion: 1,
    moduleId: STEM_EXPORT_MODULE_ID,
    state,
  });
}

function normalizeStateData(input, options = {}) {
  const allowUndo = options.allowUndo !== false;
  if (!isPlainObject(input)) throw new TypeError("state must be an object");
  if (input.version !== undefined && input.version !== STEM_EXPORT_VERSION) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.UNSUPPORTED_VERSION,
      `unsupported state version: ${String(input.version)}`,
      { version: input.version },
    );
  }
  if (input.schema !== undefined && input.schema !== STEM_EXPORT_SCHEMA) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.UNSUPPORTED_VERSION,
      `unsupported state schema: ${String(input.schema)}`,
      { schema: input.schema },
    );
  }

  const projectName = requireNonEmptyString(input.projectName ?? "project", "projectName");
  const format = input.format ?? "wav";
  if (!STEM_EXPORT_FORMATS.includes(format)) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.INVALID_FORMAT,
      `format must be one of ${STEM_EXPORT_FORMATS.join(", ")}`,
      { format },
    );
  }
  const outputDir = normalizeStemExportPath(
    input.outputDir === undefined
      ? STEM_EXPORT_DEFAULT_OUTPUT_DIR
      : requireNonEmptyString(input.outputDir, "outputDir"),
  );
  let timelineDurationMs = null;
  if (input.timelineDurationMs !== undefined && input.timelineDurationMs !== null) {
    timelineDurationMs = requireFiniteNumber(input.timelineDurationMs, "timelineDurationMs");
    if (timelineDurationMs <= 0) {
      throw new RangeError("timelineDurationMs must be greater than 0");
    }
  }
  const timing = normalizeTimingInput(input.timing ?? {});
  const filenameRule = normalizeStemExportFilenameRule(input.filenameRule ?? {});
  const existingFiles = normalizeExistingFiles(input.existingFiles ?? []);
  const loudness = normalizeStemExportLoudness(input.loudness ?? null);

  const tracks = [];
  const trackIds = new Set();
  if (input.tracks !== undefined && !Array.isArray(input.tracks)) {
    throw new TypeError("tracks must be an array");
  }
  for (const rawTrack of input.tracks ?? []) {
    const track = normalizeTrackInput(rawTrack);
    if (trackIds.has(track.id)) {
      failStemExport(
        STEM_EXPORT_ERROR_CODES.DUPLICATE_TRACK_ID,
        `중복된 트랙 id입니다: ${track.id}`,
        { trackId: track.id },
      );
    }
    trackIds.add(track.id);
    tracks.push(track);
  }

  const groups = [];
  const groupIds = new Set();
  if (input.groups !== undefined && !Array.isArray(input.groups)) {
    throw new TypeError("groups must be an array");
  }
  const rawGroups =
    input.groups === undefined ? clone(STEM_EXPORT_DEFAULT_GROUPS) : input.groups;
  for (const rawGroup of rawGroups) {
    const group = normalizeGroupInput(rawGroup);
    if (groupIds.has(group.id)) {
      failStemExport(
        STEM_EXPORT_ERROR_CODES.DUPLICATE_GROUP_ID,
        `중복된 그룹 id입니다: ${group.id}`,
        { groupId: group.id },
      );
    }
    for (const trackId of group.trackIds) {
      if (!trackIds.has(trackId)) {
        failStemExport(
          STEM_EXPORT_ERROR_CODES.TRACK_NOT_FOUND,
          `그룹 ${group.id}에 없는 트랙이 배정되었습니다: ${trackId}`,
          { groupId: group.id, trackId },
        );
      }
    }
    groupIds.add(group.id);
    groups.push(group);
  }

  let undo = null;
  if (allowUndo && input.undo !== undefined && input.undo !== null) {
    undo = normalizeSnapshot(input.undo);
  }

  return {
    version: STEM_EXPORT_VERSION,
    schema: STEM_EXPORT_SCHEMA,
    moduleId: STEM_EXPORT_MODULE_ID,
    projectName,
    format,
    outputDir,
    timelineDurationMs,
    timing,
    filenameRule,
    existingFiles,
    loudness,
    tracks,
    groups,
    undo,
  };
}

function finalizeState(raw) {
  return deepFreeze(normalizeStateData(raw, { allowUndo: true }));
}

export function assertStemExportState(state) {
  return finalizeState(state);
}

function createSnapshot(prev) {
  const stateWithoutUndo = normalizeStateData(prev, { allowUndo: false });
  return deepFreeze({
    snapshotVersion: 1,
    moduleId: STEM_EXPORT_MODULE_ID,
    state: stateWithoutUndo,
  });
}

function withUndo(prev, rawNext) {
  return finalizeState({ ...rawNext, undo: createSnapshot(prev) });
}

function findGroup(state, groupId) {
  if (typeof groupId !== "string" || groupId.trim() === "") {
    throw new TypeError("groupId must be a non-empty string");
  }
  const group = state.groups.find((candidate) => candidate.id === groupId);
  if (!group) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.GROUP_NOT_FOUND,
      `그룹을 찾을 수 없습니다: ${groupId}`,
      { groupId },
    );
  }
  return group;
}

function findTrack(state, trackId) {
  if (typeof trackId !== "string" || trackId.trim() === "") {
    throw new TypeError("trackId must be a non-empty string");
  }
  const track = state.tracks.find((candidate) => candidate.id === trackId);
  if (!track) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.TRACK_NOT_FOUND,
      `트랙을 찾을 수 없습니다: ${trackId}`,
      { trackId },
    );
  }
  return track;
}

function assertAllowedKeys(patch, allowed, code) {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(patch)) {
    if (!allowedSet.has(key)) {
      failStemExport(code, `알 수 없는 필드입니다: ${key}`, { field: key, allowed });
    }
  }
}

function extractPatch(command, excludedKeys) {
  if (isPlainObject(command.patch)) return command.patch;
  const excluded = new Set(excludedKeys);
  const patch = {};
  for (const [key, value] of Object.entries(command)) {
    if (!excluded.has(key)) patch[key] = value;
  }
  return patch;
}

function applyAssignmentsInput(groups, tracks, assignments) {
  const trackIds = new Set(tracks.map((track) => track.id));
  const groupIds = new Set(groups.map((group) => group.id));
  const add = (groupId, trackId) => {
    if (!groupIds.has(groupId)) {
      failStemExport(
        STEM_EXPORT_ERROR_CODES.GROUP_NOT_FOUND,
        `그룹을 찾을 수 없습니다: ${groupId}`,
        { groupId },
      );
    }
    if (!trackIds.has(trackId)) {
      failStemExport(
        STEM_EXPORT_ERROR_CODES.TRACK_NOT_FOUND,
        `트랙을 찾을 수 없습니다: ${trackId}`,
        { trackId },
      );
    }
    const group = groups.find((candidate) => candidate.id === groupId);
    if (!group.trackIds.includes(trackId)) group.trackIds.push(trackId);
  };

  if (assignments === undefined || assignments === null) return;
  if (Array.isArray(assignments)) {
    for (const item of assignments) {
      if (!isPlainObject(item)) throw new TypeError("assignments entries must be objects");
      const groupId = item.groupId ?? item.group_id;
      const trackId = item.trackId ?? item.track_id;
      add(requireNonEmptyString(groupId, "assignment.groupId"), requireNonEmptyString(trackId, "assignment.trackId"));
    }
    return;
  }
  if (!isPlainObject(assignments)) {
    throw new TypeError("assignments must be an array or object");
  }
  for (const [groupId, value] of Object.entries(assignments)) {
    const list = Array.isArray(value) ? value : [value];
    for (const [index, rawTrackId] of list.entries()) {
      add(
        requireNonEmptyString(groupId, "assignment.groupId"),
        requireNonEmptyString(rawTrackId, `assignment.${groupId}[${index}]`),
      );
    }
  }
}

// --- Create / snapshot / serialize ----------------------------------------

export function createStemExportState(options = {}) {
  if (!isPlainObject(options)) throw new TypeError("options must be an object");
  const timingInput = { ...(options.timing ?? {}) };
  if (options.startOffsetMs !== undefined) timingInput.startOffsetMs = options.startOffsetMs;
  if (options.tailMs !== undefined) timingInput.tailMs = options.tailMs;

  const raw = {
    version: STEM_EXPORT_VERSION,
    schema: STEM_EXPORT_SCHEMA,
    moduleId: STEM_EXPORT_MODULE_ID,
    projectName: options.projectName ?? "project",
    format: options.format ?? "wav",
    outputDir: options.outputDir ?? STEM_EXPORT_DEFAULT_OUTPUT_DIR,
    timelineDurationMs: options.timelineDurationMs ?? null,
    timing: timingInput,
    filenameRule: options.filenameRule ?? {},
    existingFiles: options.existingFiles ?? [],
    loudness: options.loudness ?? null,
    tracks: options.tracks ?? [],
    groups: options.groups === undefined ? clone(STEM_EXPORT_DEFAULT_GROUPS) : clone(options.groups),
    undo: null,
  };
  const normalized = normalizeStateData(raw);
  applyAssignmentsInput(normalized.groups, normalized.tracks, options.assignments);
  return finalizeState(normalized);
}

export function takeStemExportSnapshot(state) {
  const base = assertStemExportState(state);
  return createSnapshot(base);
}

export function restoreStemExportSnapshot(snapshot) {
  const normalized = normalizeSnapshot(snapshot);
  return finalizeState({ ...normalized.state, undo: null });
}

export function canUndoStemExport(state) {
  const base = assertStemExportState(state);
  return base.undo !== null;
}

export function undoStemExportState(state) {
  const base = assertStemExportState(state);
  if (base.undo === null) {
    failStemExport(STEM_EXPORT_ERROR_CODES.NO_UNDO, "되돌릴 스냅샷이 없습니다.");
  }
  return restoreStemExportSnapshot(base.undo);
}

export function clearStemExportUndo(state) {
  const base = assertStemExportState(state);
  if (base.undo === null) return base;
  return finalizeState({ ...base, undo: null });
}

export function serializeStemExportState(state) {
  const base = assertStemExportState(state);
  return JSON.stringify(base);
}

export function deserializeStemExportState(input) {
  let parsed;
  if (typeof input === "string") {
    try {
      parsed = JSON.parse(input);
    } catch {
      failStemExport(STEM_EXPORT_ERROR_CODES.INVALID_STATE, "state JSON을 해석할 수 없습니다.");
    }
  } else {
    parsed = input;
  }
  if (!isPlainObject(parsed)) throw new TypeError("state must be an object or JSON string");
  return finalizeState(parsed);
}

// --- Groups ----------------------------------------------------------------

export function defineStemExportGroup(state, input) {
  const base = assertStemExportState(state);
  const group = normalizeGroupInput(input);
  if (base.groups.some((candidate) => candidate.id === group.id)) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.DUPLICATE_GROUP_ID,
      `중복된 그룹 id입니다: ${group.id}`,
      { groupId: group.id },
    );
  }
  const trackIds = new Set(base.tracks.map((track) => track.id));
  for (const trackId of group.trackIds) {
    if (!trackIds.has(trackId)) {
      failStemExport(
        STEM_EXPORT_ERROR_CODES.TRACK_NOT_FOUND,
        `트랙을 찾을 수 없습니다: ${trackId}`,
        { trackId },
      );
    }
  }
  return withUndo(base, { ...base, groups: [...base.groups, group] });
}

export function updateStemExportGroup(state, groupId, patch) {
  const base = assertStemExportState(state);
  const current = findGroup(base, groupId);
  if (!isPlainObject(patch)) throw new TypeError("patch must be an object");
  assertAllowedKeys(
    patch,
    [
      "id",
      "role",
      "name",
      "icon",
      "color",
      "muted",
      "solo",
      "inheritVolume",
      "inheritPan",
      "volumeDb",
      "pan",
      "trackIds",
    ],
    STEM_EXPORT_ERROR_CODES.INVALID_GROUP_PATCH,
  );
  if (patch.id !== undefined && patch.id !== groupId) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.INVALID_GROUP_PATCH,
      "group.id는 변경할 수 없습니다. 새 그룹을 정의하세요.",
      { groupId, id: patch.id },
    );
  }
  const next = normalizeGroupInput(patch, current);
  const trackIds = new Set(base.tracks.map((track) => track.id));
  for (const trackId of next.trackIds) {
    if (!trackIds.has(trackId)) {
      failStemExport(
        STEM_EXPORT_ERROR_CODES.TRACK_NOT_FOUND,
        `트랙을 찾을 수 없습니다: ${trackId}`,
        { trackId },
      );
    }
  }
  if (sameJson(next, current)) return base;
  return withUndo(base, {
    ...base,
    groups: base.groups.map((group) => (group.id === groupId ? next : group)),
  });
}

export function removeStemExportGroup(state, groupId) {
  const base = assertStemExportState(state);
  findGroup(base, groupId);
  return withUndo(base, {
    ...base,
    groups: base.groups.filter((group) => group.id !== groupId),
  });
}

// --- Tracks ----------------------------------------------------------------

export function addStemExportTrack(state, input) {
  const base = assertStemExportState(state);
  const track = normalizeTrackInput(input);
  if (base.tracks.some((candidate) => candidate.id === track.id)) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.DUPLICATE_TRACK_ID,
      `중복된 트랙 id입니다: ${track.id}`,
      { trackId: track.id },
    );
  }
  return withUndo(base, { ...base, tracks: [...base.tracks, track] });
}

export function updateStemExportTrack(state, trackId, patch) {
  const base = assertStemExportState(state);
  const current = findTrack(base, trackId);
  if (!isPlainObject(patch)) throw new TypeError("patch must be an object");
  assertAllowedKeys(
    patch,
    ["id", "name", "volumeDb", "pan", "muted", "exportEnabled"],
    STEM_EXPORT_ERROR_CODES.INVALID_TRACK_PATCH,
  );
  if (patch.id !== undefined && patch.id !== trackId) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.INVALID_TRACK_PATCH,
      "track.id는 변경할 수 없습니다.",
      { trackId, id: patch.id },
    );
  }
  const next = normalizeTrackInput(patch, current);
  if (sameJson(next, current)) return base;
  return withUndo(base, {
    ...base,
    tracks: base.tracks.map((track) => (track.id === trackId ? next : track)),
  });
}

export function removeStemExportTrack(state, trackId) {
  const base = assertStemExportState(state);
  findTrack(base, trackId);
  return withUndo(base, {
    ...base,
    tracks: base.tracks.filter((track) => track.id !== trackId),
    groups: base.groups.map((group) => ({
      ...group,
      trackIds: group.trackIds.filter((id) => id !== trackId),
    })),
  });
}

// --- Assignments -----------------------------------------------------------

export function assignStemExportTrack(state, trackId, groupId) {
  const base = assertStemExportState(state);
  findTrack(base, trackId);
  const group = findGroup(base, groupId);
  if (group.trackIds.includes(trackId)) return base;
  return withUndo(base, {
    ...base,
    groups: base.groups.map((candidate) =>
      candidate.id === groupId
        ? { ...candidate, trackIds: [...candidate.trackIds, trackId] }
        : candidate,
    ),
  });
}

export function unassignStemExportTrack(state, trackId, groupId) {
  const base = assertStemExportState(state);
  findTrack(base, trackId);
  const group = findGroup(base, groupId);
  if (!group.trackIds.includes(trackId)) return base;
  return withUndo(base, {
    ...base,
    groups: base.groups.map((candidate) =>
      candidate.id === groupId
        ? { ...candidate, trackIds: candidate.trackIds.filter((id) => id !== trackId) }
        : candidate,
    ),
  });
}

export function setStemExportTrackGroups(state, trackId, groupIds) {
  const base = assertStemExportState(state);
  findTrack(base, trackId);
  if (!Array.isArray(groupIds)) throw new TypeError("groupIds must be an array");
  const normalizedGroupIds = [];
  const seen = new Set();
  for (const [index, rawGroupId] of groupIds.entries()) {
    const groupId = requireNonEmptyString(rawGroupId, `groupIds[${index}]`);
    if (seen.has(groupId)) continue;
    seen.add(groupId);
    findGroup(base, groupId);
    normalizedGroupIds.push(groupId);
  }
  const nextGroups = base.groups.map((group) => {
    const has = group.trackIds.includes(trackId);
    const shouldHave = normalizedGroupIds.includes(group.id);
    if (has === shouldHave) return group;
    return {
      ...group,
      trackIds: shouldHave
        ? [...group.trackIds, trackId]
        : group.trackIds.filter((id) => id !== trackId),
    };
  });
  if (sameJson(nextGroups, base.groups)) return base;
  return withUndo(base, { ...base, groups: nextGroups });
}

// --- Group mute / solo / inherit mix --------------------------------------

export function setStemExportGroupMuted(state, groupId, muted) {
  const base = assertStemExportState(state);
  const group = findGroup(base, groupId);
  requireBoolean(muted, "muted");
  if (group.muted === muted) return base;
  return withUndo(base, {
    ...base,
    groups: base.groups.map((candidate) =>
      candidate.id === groupId ? { ...candidate, muted } : candidate,
    ),
  });
}

export function setStemExportGroupSolo(state, groupId, solo) {
  const base = assertStemExportState(state);
  const group = findGroup(base, groupId);
  requireBoolean(solo, "solo");
  if (group.solo === solo) return base;
  return withUndo(base, {
    ...base,
    groups: base.groups.map((candidate) =>
      candidate.id === groupId ? { ...candidate, solo } : candidate,
    ),
  });
}

export function setStemExportGroupMix(state, groupId, patch) {
  const base = assertStemExportState(state);
  const current = findGroup(base, groupId);
  if (!isPlainObject(patch)) throw new TypeError("patch must be an object");
  assertAllowedKeys(
    patch,
    ["inheritVolume", "inheritPan", "volumeDb", "pan"],
    STEM_EXPORT_ERROR_CODES.INVALID_GROUP_PATCH,
  );
  const next = normalizeGroupInput(patch, current);
  if (sameJson(next, current)) return base;
  return withUndo(base, {
    ...base,
    groups: base.groups.map((group) => (group.id === groupId ? next : group)),
  });
}

// --- Export settings -------------------------------------------------------

export function setStemExportTiming(state, patch) {
  const base = assertStemExportState(state);
  if (!isPlainObject(patch)) throw new TypeError("patch must be an object");
  assertAllowedKeys(
    patch,
    ["startOffsetMs", "tailMs"],
    STEM_EXPORT_ERROR_CODES.INVALID_TIMING,
  );
  const next = normalizeTimingInput(patch, base.timing);
  if (sameJson(next, base.timing)) return base;
  return withUndo(base, { ...base, timing: next });
}

export function setStemExportFilenameRule(state, patch) {
  const base = assertStemExportState(state);
  if (!isPlainObject(patch)) throw new TypeError("patch must be an object");
  assertAllowedKeys(
    patch,
    [
      "template",
      "collisionPolicy",
      "suffixSeparator",
      "suffixStart",
      "maxSuffix",
      "caseSensitive",
      "unicodeForm",
      "maxFilenameLength",
    ],
    STEM_EXPORT_ERROR_CODES.INVALID_FILENAME_RULE,
  );
  const next = normalizeStemExportFilenameRule(patch, base.filenameRule);
  if (sameJson(next, base.filenameRule)) return base;
  return withUndo(base, { ...base, filenameRule: next });
}

export function setStemExportExistingFiles(state, files) {
  const base = assertStemExportState(state);
  const next = normalizeExistingFiles(files);
  if (sameJson(next, base.existingFiles)) return base;
  return withUndo(base, { ...base, existingFiles: next });
}

export function setStemExportFormat(state, format) {
  const base = assertStemExportState(state);
  if (!STEM_EXPORT_FORMATS.includes(format)) {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.INVALID_FORMAT,
      `format must be one of ${STEM_EXPORT_FORMATS.join(", ")}`,
      { format },
    );
  }
  if (base.format === format) return base;
  return withUndo(base, { ...base, format });
}

export function setStemExportProjectName(state, projectName) {
  const base = assertStemExportState(state);
  const next = requireNonEmptyString(projectName, "projectName");
  if (base.projectName === next) return base;
  return withUndo(base, { ...base, projectName: next });
}

export function setStemExportTimelineDuration(state, durationMs) {
  const base = assertStemExportState(state);
  let next = null;
  if (durationMs !== null) {
    next = requireFiniteNumber(durationMs, "timelineDurationMs");
    if (next <= 0) throw new RangeError("timelineDurationMs must be greater than 0");
  }
  if (base.timelineDurationMs === next) return base;
  return withUndo(base, { ...base, timelineDurationMs: next });
}

export function setStemExportOutputDir(state, outputDir) {
  const base = assertStemExportState(state);
  const next = normalizeStemExportPath(requireNonEmptyString(outputDir, "outputDir"));
  if (base.outputDir === next) return base;
  return withUndo(base, { ...base, outputDir: next });
}

export function setStemExportLoudness(state, loudness) {
  const base = assertStemExportState(state);
  const next = normalizeStemExportLoudness(loudness);
  if (sameJson(next, base.loudness)) return base;
  return withUndo(base, { ...base, loudness: next });
}

// --- Command / recipe boundary (AI recipe + MCP) ---------------------------

export function executeStemExportCommand(state, command) {
  const base = assertStemExportState(state);
  if (!isPlainObject(command) || typeof command.type !== "string") {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.INVALID_COMMAND,
      "command must be an object with a string type",
    );
  }
  const trackId = command.trackId ?? command.track_id;
  const groupId = command.groupId ?? command.group_id;

  switch (command.type) {
    case "defineGroup":
      return defineStemExportGroup(base, command.group ?? command);
    case "updateGroup":
      return updateStemExportGroup(
        base,
        groupId ?? command.id,
        extractPatch(command, ["type", "groupId", "group_id", "id", "patch"]),
      );
    case "removeGroup":
      return removeStemExportGroup(base, groupId ?? command.id);
    case "addTrack":
      return addStemExportTrack(base, command.track ?? command);
    case "updateTrack":
      return updateStemExportTrack(
        base,
        trackId ?? command.id,
        extractPatch(command, ["type", "trackId", "track_id", "id", "patch"]),
      );
    case "removeTrack":
      return removeStemExportTrack(base, trackId ?? command.id);
    case "assignTrack":
      return assignStemExportTrack(base, trackId, groupId);
    case "unassignTrack":
      return unassignStemExportTrack(base, trackId, groupId);
    case "setTrackGroups":
      return setStemExportTrackGroups(base, trackId, command.groupIds ?? command.group_ids);
    case "setGroupMuted":
      return setStemExportGroupMuted(base, groupId, command.muted);
    case "setGroupSolo":
      return setStemExportGroupSolo(base, groupId, command.solo);
    case "setGroupMix":
      return setStemExportGroupMix(
        base,
        groupId,
        extractPatch(command, ["type", "groupId", "group_id", "patch"]),
      );
    case "setTiming":
      return setStemExportTiming(
        base,
        isPlainObject(command.timing)
          ? command.timing
          : extractPatch(command, ["type", "patch"]),
      );
    case "setFilenameRule":
      return setStemExportFilenameRule(
        base,
        command.rule ?? command.filenameRule ?? extractPatch(command, ["type", "rule", "filenameRule", "patch"]),
      );
    case "setExistingFiles":
      return setStemExportExistingFiles(base, command.files ?? command.existingFiles);
    case "setFormat":
      return setStemExportFormat(base, command.format);
    case "setProjectName":
      return setStemExportProjectName(base, command.projectName);
    case "setTimelineDuration":
      return setStemExportTimelineDuration(base, command.durationMs ?? command.timelineDurationMs);
    case "setOutputDir":
      return setStemExportOutputDir(base, command.outputDir ?? command.dir);
    case "setLoudness":
      return setStemExportLoudness(base, command.loudness ?? null);
    case "undo":
      return undoStemExportState(base);
    case "clearUndo":
      return clearStemExportUndo(base);
    default:
      failStemExport(
        STEM_EXPORT_ERROR_CODES.INVALID_COMMAND,
        `unknown command type: ${command.type}`,
        { type: command.type },
      );
  }
}

export function applyStemExportRecipe(state, recipe) {
  let base = assertStemExportState(state);
  let steps;
  if (Array.isArray(recipe)) {
    steps = recipe;
  } else if (isPlainObject(recipe)) {
    if (recipe.version !== undefined && recipe.version !== STEM_EXPORT_VERSION) {
      failStemExport(
        STEM_EXPORT_ERROR_CODES.UNSUPPORTED_VERSION,
        `unsupported recipe version: ${String(recipe.version)}`,
        { version: recipe.version },
      );
    }
    if (!Array.isArray(recipe.steps)) {
      failStemExport(
        STEM_EXPORT_ERROR_CODES.INVALID_RECIPE,
        "recipe.steps must be an array",
      );
    }
    steps = recipe.steps;
  } else {
    failStemExport(
      STEM_EXPORT_ERROR_CODES.INVALID_RECIPE,
      "recipe must be an array or object with steps",
    );
  }
  for (const command of steps) {
    base = executeStemExportCommand(base, command);
  }
  return base;
}

// Re-exported here so callers can validate role values without importing constants directly.
export { STEM_EXPORT_ROLES, STEM_EXPORT_COLLISION_POLICIES, STEM_EXPORT_DEFAULT_FILENAME_RULE };
