// Assignment diagnostics, export plan, icon-first UI model and handoffs to
// existing export queue / loudness modules.

import {
  STEM_EXPORT_BLOCK_CODES,
  STEM_EXPORT_COLLISION_STATUSES,
  STEM_EXPORT_ROLE_META,
  STEM_EXPORT_UI_ICONS,
  STEM_EXPORT_WARNING_CODES,
} from "./constants.mjs";
import {
  renderStemExportFilename,
  resolveStemExportFilenames,
} from "./filename.mjs";
import { getStemExportPlatformInfo } from "./platform.mjs";
import { assertStemExportState, canUndoStemExport } from "./state.mjs";

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function deepFreeze(value) {
  if (value === null || typeof value !== "object") return value;
  if (Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

function warning(code, message, extra = {}) {
  return {
    code,
    severity: "warning",
    message,
    ...extra,
  };
}

export function analyzeStemExportAssignments(state) {
  const base = assertStemExportState(state);
  const trackById = new Map(base.tracks.map((track) => [track.id, track]));
  const trackGroupIds = new Map(base.tracks.map((track) => [track.id, []]));
  for (const group of base.groups) {
    for (const trackId of group.trackIds) {
      const list = trackGroupIds.get(trackId);
      if (list) list.push(group.id);
    }
  }

  const duplicateAssignments = [];
  const unassignedTracks = [];
  const warnings = [];

  for (const track of base.tracks) {
    const groupIds = trackGroupIds.get(track.id) ?? [];
    if (groupIds.length > 1) {
      const item = {
        trackId: track.id,
        trackName: track.name,
        groupIds: [...groupIds],
      };
      duplicateAssignments.push(item);
      warnings.push(
        warning(
          STEM_EXPORT_WARNING_CODES.DUPLICATE_ASSIGNMENT,
          `트랙이 여러 스템 그룹에 중복 배정되었습니다: ${track.name}`,
          { trackId: track.id, trackName: track.name, groupIds: [...groupIds] },
        ),
      );
    } else if (groupIds.length === 0) {
      const item = { trackId: track.id, trackName: track.name };
      unassignedTracks.push(item);
      warnings.push(
        warning(
          STEM_EXPORT_WARNING_CODES.UNASSIGNED_TRACK,
          `어떤 스템 그룹에도 배정되지 않은 트랙입니다: ${track.name}`,
          { trackId: track.id, trackName: track.name },
        ),
      );
    }
  }

  const emptyGroups = [];
  for (const group of base.groups) {
    if (group.trackIds.length === 0) {
      const item = { groupId: group.id, role: group.role, name: group.name };
      emptyGroups.push(item);
      warnings.push(
        warning(
          STEM_EXPORT_WARNING_CODES.EMPTY_GROUP,
          `트랙이 배정되지 않은 스템 그룹입니다: ${group.name}`,
          { groupId: group.id, role: group.role },
        ),
      );
    }
  }

  const assignedTrackCount = base.tracks.length - unassignedTracks.length;
  return deepFreeze({
    warnings,
    duplicateAssignments,
    unassignedTracks,
    emptyGroups,
    groupCount: base.groups.length,
    trackCount: base.tracks.length,
    assignedTrackCount,
    unassignedTrackCount: unassignedTracks.length,
    duplicateTrackCount: duplicateAssignments.length,
  });
}

function computeTiming(base) {
  const { startOffsetMs, tailMs } = base.timing;
  let startMs = null;
  let endMs = null;
  let durationMs = null;
  if (base.timelineDurationMs !== null) {
    startMs = startOffsetMs;
    endMs = base.timelineDurationMs + startOffsetMs + tailMs;
    durationMs = endMs - startMs;
  }
  return { startOffsetMs, tailMs, startMs, endMs, durationMs };
}

function blocked(code, message, extra = {}) {
  return { code, message, ...extra };
}

function mapIncludedTrack(track, group) {
  const volumeSource = group.inheritVolume ? "track" : "group";
  const panSource = group.inheritPan ? "track" : "group";
  return {
    trackId: track.id,
    name: track.name,
    volumeDb: track.volumeDb,
    pan: track.pan,
    effectiveVolumeDb: group.inheritVolume ? track.volumeDb : group.volumeDb,
    effectivePan: group.inheritPan ? track.pan : group.pan,
    volumeSource,
    panSource,
  };
}

export function buildStemExportPlan(state, options = {}) {
  if (!isPlainObject(options)) throw new TypeError("options must be an object");
  const base = assertStemExportState(state);
  const analysis = analyzeStemExportAssignments(base);
  const trackById = new Map(base.tracks.map((track) => [track.id, track]));
  const soloActive = base.groups.some((group) => group.solo);
  const timing = computeTiming(base);

  const preliminary = base.groups.map((group, index) => {
    const soloPass = !soloActive || group.solo;
    const assignedTracks = group.trackIds
      .map((trackId) => trackById.get(trackId))
      .filter(Boolean);
    const includedTracks = assignedTracks.filter(
      (track) => !track.muted && track.exportEnabled,
    );
    const excludedTracks = assignedTracks
      .filter((track) => track.muted || !track.exportEnabled)
      .map((track) => {
        const reasons = [];
        if (track.muted) reasons.push(STEM_EXPORT_WARNING_CODES.TRACK_MUTED);
        if (!track.exportEnabled) reasons.push(STEM_EXPORT_WARNING_CODES.TRACK_EXPORT_DISABLED);
        return { trackId: track.id, name: track.name, reasons };
      });

    const baseBlockedReasons = [];
    if (group.muted) {
      baseBlockedReasons.push(
        blocked(STEM_EXPORT_BLOCK_CODES.GROUP_MUTED, "그룹이 음소거되어 제외됩니다."),
      );
    }
    if (!soloPass) {
      baseBlockedReasons.push(
        blocked(STEM_EXPORT_BLOCK_CODES.NOT_SOLO, "솔로 활성 상태에서 선택되지 않았습니다."),
      );
    }
    if (assignedTracks.length === 0) {
      baseBlockedReasons.push(
        blocked(STEM_EXPORT_BLOCK_CODES.NO_TRACKS, "배정된 트랙이 없습니다."),
      );
    } else if (includedTracks.length === 0) {
      baseBlockedReasons.push(
        blocked(
          STEM_EXPORT_BLOCK_CODES.NO_AUDIBLE_TRACKS,
          "내보낼 수 있는 트랙이 없습니다(음소거 또는 내보내기 비활성).",
        ),
      );
    }

    return {
      group,
      index,
      assignedTracks,
      includedTracks,
      excludedTracks,
      baseBlockedReasons,
      candidateForFilename: baseBlockedReasons.length === 0,
    };
  });

  const filenameCandidates = preliminary
    .filter((entry) => entry.candidateForFilename)
    .map((entry) => entry.group.id);
  const resolvedFilenames = resolveStemExportFilenames(base, {
    groupIds: filenameCandidates,
    existingFiles: options.existingFiles,
  });
  const filenameByGroupId = new Map(
    resolvedFilenames.items.map((item) => [item.groupId, item]),
  );

  const collisionWarnings = [];
  const stems = preliminary.map((entry) => {
    const { group, index, assignedTracks, includedTracks, excludedTracks } = entry;
    const blockedReasons = [...entry.baseBlockedReasons];
    const groupWarnings = [];

    for (const duplicate of analysis.duplicateAssignments) {
      if (duplicate.groupIds.includes(group.id)) {
        groupWarnings.push(
          warning(
            STEM_EXPORT_WARNING_CODES.DUPLICATE_ASSIGNMENT,
            `트랙이 여러 그룹에 중복 배정되었습니다: ${duplicate.trackName}`,
            {
              groupId: group.id,
              trackId: duplicate.trackId,
              groupIds: [...duplicate.groupIds],
            },
          ),
        );
      }
    }

    const resolved = filenameByGroupId.get(group.id);
    let filename;
    let collision;
    if (resolved) {
      filename = resolved.resolved;
      collision = {
        status: resolved.status,
        reason: resolved.reason,
        filename: resolved.filename,
        resolved: resolved.resolved,
      };
      if (
        resolved.status === STEM_EXPORT_COLLISION_STATUSES.CANCELLED ||
        resolved.status === STEM_EXPORT_COLLISION_STATUSES.ERROR
      ) {
        blockedReasons.push(
          blocked(
            STEM_EXPORT_BLOCK_CODES.FILENAME_COLLISION,
            resolved.status === STEM_EXPORT_COLLISION_STATUSES.CANCELLED
              ? "파일명 충돌 정책이 취소(cancel)라 내보낼 수 없습니다."
              : "파일명 충돌 접미사 한도를 초과했습니다.",
            { collisionStatus: resolved.status, collisionReason: resolved.reason },
          ),
        );
      } else if (resolved.status === STEM_EXPORT_COLLISION_STATUSES.RENUMBERED) {
        const item = warning(
          STEM_EXPORT_WARNING_CODES.FILENAME_RENUMBERED,
          `파일명 충돌로 이름이 변경되었습니다: ${resolved.filename} → ${resolved.resolved}`,
          {
            groupId: group.id,
            collisionReason: resolved.reason,
            filename: resolved.filename,
            resolved: resolved.resolved,
          },
        );
        groupWarnings.push(item);
        collisionWarnings.push(item);
      } else if (resolved.status === STEM_EXPORT_COLLISION_STATUSES.OVERWRITE) {
        const item = warning(
          STEM_EXPORT_WARNING_CODES.FILENAME_OVERWRITE,
          `기존 파일을 덮어씁니다: ${resolved.resolved}`,
          {
            groupId: group.id,
            collisionReason: resolved.reason,
            filename: resolved.filename,
            resolved: resolved.resolved,
          },
        );
        groupWarnings.push(item);
        collisionWarnings.push(item);
      }
    } else {
      const preview = renderStemExportFilename(base, group, index + 1);
      filename = preview;
      collision = {
        status: STEM_EXPORT_COLLISION_STATUSES.SKIPPED,
        reason: null,
        filename: preview,
        resolved: preview,
      };
    }

    const ready = blockedReasons.length === 0;
    const roleMeta = STEM_EXPORT_ROLE_META[group.role];
    return {
      groupId: group.id,
      role: group.role,
      roleLabel: roleMeta.label,
      name: group.name,
      icon: group.icon,
      color: group.color,
      status: ready ? "ready" : "blocked",
      included: ready,
      muted: group.muted,
      solo: group.solo,
      inheritVolume: group.inheritVolume,
      inheritPan: group.inheritPan,
      volumeDb: group.volumeDb,
      pan: group.pan,
      assignedTrackIds: [...group.trackIds],
      includedTracks: includedTracks.map((track) => mapIncludedTrack(track, group)),
      excludedTracks,
      trackCount: includedTracks.length,
      filename,
      baseFilename: collision.filename,
      collision,
      timing: { ...timing },
      blockedReasons,
      warnings: groupWarnings,
    };
  });

  const readyStems = stems.filter((stem) => stem.included);
  const queueItems = readyStems.map((stem) => ({
    id: `stem-${stem.groupId}`,
    presetName: `stem:${stem.groupId}`,
    outputFileName: stem.filename,
    weight: 1,
  }));

  const warnings = [...analysis.warnings, ...collisionWarnings];
  const readyCount = readyStems.length;
  const blockedCount = stems.length - readyCount;

  return deepFreeze({
    version: base.version,
    schema: base.schema,
    projectName: base.projectName,
    format: base.format,
    outputDir: base.outputDir,
    filenameRule: base.filenameRule,
    timing,
    soloActive,
    loudness: base.loudness,
    stems,
    queueItems,
    warnings,
    assignmentAnalysis: analysis,
    readyCount,
    blockedCount,
    canExport: readyCount > 0,
  });
}

export function getStemExportUi(state, options = {}) {
  const base = assertStemExportState(state);
  const plan = buildStemExportPlan(base, options);
  const analysis = plan.assignmentAnalysis;
  const trackGroupIds = new Map(base.tracks.map((track) => [track.id, []]));
  for (const group of base.groups) {
    for (const trackId of group.trackIds) {
      const list = trackGroupIds.get(trackId);
      if (list) list.push(group.id);
    }
  }

  const groups = plan.stems.map((stem) => {
    const mutedBlocked = stem.blockedReasons.some(
      (reason) => reason.code === STEM_EXPORT_BLOCK_CODES.GROUP_MUTED,
    );
    const statusIcon = stem.included
      ? STEM_EXPORT_UI_ICONS.ready
      : mutedBlocked
        ? STEM_EXPORT_UI_ICONS.mute
        : STEM_EXPORT_UI_ICONS.blocked;
    const badges = [];
    if (stem.solo) {
      badges.push({ icon: STEM_EXPORT_UI_ICONS.solo, tone: "accent", active: true });
    }
    if (stem.muted) {
      badges.push({ icon: STEM_EXPORT_UI_ICONS.mute, tone: "muted", active: true });
    }
    badges.push({
      icon: STEM_EXPORT_UI_ICONS.track,
      tone: "neutral",
      count: stem.trackCount,
    });
    return {
      id: stem.groupId,
      role: stem.role,
      roleLabel: stem.roleLabel,
      name: stem.name,
      icon: stem.icon,
      color: stem.color,
      muted: stem.muted,
      solo: stem.solo,
      inheritVolume: stem.inheritVolume,
      inheritPan: stem.inheritPan,
      volumeDb: stem.volumeDb,
      pan: stem.pan,
      trackCount: stem.trackCount,
      assignedTrackIds: stem.assignedTrackIds,
      filename: stem.filename,
      status: stem.status,
      statusIcon,
      blockedCodes: stem.blockedReasons.map((reason) => reason.code),
      collision: stem.collision,
      badges,
      actions: [
        {
          id: "toggleMute",
          icon: stem.muted ? STEM_EXPORT_UI_ICONS.unmute : STEM_EXPORT_UI_ICONS.mute,
          active: stem.muted,
        },
        {
          id: "toggleSolo",
          icon: STEM_EXPORT_UI_ICONS.solo,
          active: stem.solo,
        },
        {
          id: "editMix",
          icon: STEM_EXPORT_UI_ICONS.mix,
          active: !(stem.inheritVolume && stem.inheritPan),
        },
        {
          id: "assignTracks",
          icon: STEM_EXPORT_UI_ICONS.assign,
          active: stem.assignedTrackIds.length > 0,
        },
      ],
      warnings: stem.warnings,
    };
  });

  const tracks = base.tracks.map((track) => {
    const groupIds = trackGroupIds.get(track.id) ?? [];
    const warningIcons = [];
    if (groupIds.length === 0) warningIcons.push(STEM_EXPORT_UI_ICONS.warning);
    if (groupIds.length > 1) warningIcons.push(STEM_EXPORT_UI_ICONS.collision);
    return {
      id: track.id,
      name: track.name,
      icon: STEM_EXPORT_UI_ICONS.track,
      groupIds: [...groupIds],
      assigned: groupIds.length > 0,
      duplicate: groupIds.length > 1,
      muted: track.muted,
      exportEnabled: track.exportEnabled,
      warningIcons,
    };
  });

  const toolbar = [
    {
      id: "export",
      icon: STEM_EXPORT_UI_ICONS.exportAction,
      label: "내보내기",
      enabled: plan.canExport,
      badge: plan.readyCount,
    },
    {
      id: "undo",
      icon: STEM_EXPORT_UI_ICONS.undoAction,
      label: "되돌리기",
      enabled: canUndoStemExport(base),
    },
  ];

  const warnings = plan.warnings.map((item) => ({
    ...item,
    icon:
      item.code === STEM_EXPORT_WARNING_CODES.DUPLICATE_ASSIGNMENT
        ? STEM_EXPORT_UI_ICONS.collision
        : STEM_EXPORT_UI_ICONS.warning,
  }));

  return deepFreeze({
    header: {
      icon: STEM_EXPORT_UI_ICONS.module,
      title: "스템 내보내기",
      projectName: base.projectName,
      format: base.format,
    },
    summary: {
      ready: plan.readyCount,
      blocked: plan.blockedCount,
      warnings: plan.warnings.length,
      duplicateAssignments: analysis.duplicateAssignments.length,
      unassignedTracks: analysis.unassignedTracks.length,
      soloActive: plan.soloActive,
    },
    groups,
    tracks,
    toolbar,
    warnings,
    collisions: plan.stems
      .filter((stem) => stem.collision.reason !== null)
      .map((stem) => ({
        groupId: stem.groupId,
        icon: STEM_EXPORT_UI_ICONS.collision,
        filename: stem.collision.filename,
        resolved: stem.collision.resolved,
        status: stem.collision.status,
        reason: stem.collision.reason,
      })),
    timing: plan.timing,
    loudness: plan.loudness,
    outputDir: base.outputDir,
    platform: getStemExportPlatformInfo(),
    canExport: plan.canExport,
    queueItemCount: plan.queueItems.length,
  });
}

function isPlanLike(value) {
  return (
    isPlainObject(value) &&
    Array.isArray(value.stems) &&
    Array.isArray(value.queueItems) &&
    typeof value.projectName === "string"
  );
}

// Handoff to existing export-queue-ui module. Does not implement queue transitions.
export function toStemExportQueueItems(planOrState, options = {}) {
  const plan = isPlanLike(planOrState)
    ? planOrState
    : buildStemExportPlan(planOrState, options);
  return deepFreeze(
    plan.queueItems.map((item) => ({
      id: item.id,
      presetName: item.presetName,
      outputFileName: item.outputFileName,
      weight: item.weight ?? 1,
    })),
  );
}

// Handoff to existing loudness-normalize-ui module. No loudness/gain math is duplicated here.
export function createStemExportLoudnessHandoff(planOrState, options = {}) {
  const plan = isPlanLike(planOrState)
    ? planOrState
    : buildStemExportPlan(planOrState, options);
  if (!plan.loudness) return null;
  const stems = plan.stems
    .filter((stem) => stem.included)
    .map((stem) => ({
      groupId: stem.groupId,
      role: stem.role,
      trackIds: stem.includedTracks.map((track) => track.trackId),
      filename: stem.filename,
    }));
  return deepFreeze({
    module: "loudness-normalize-ui",
    scope: plan.loudness.scope ?? "track",
    preset: plan.loudness.preset,
    target: plan.loudness.target,
    stems,
  });
}

