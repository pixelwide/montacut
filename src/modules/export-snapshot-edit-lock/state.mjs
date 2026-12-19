// export-snapshot-edit-lock/state.mjs
// 순수 상태 전이: 내보내기 시작(스냅샷 고정) → 렌더 중 편집 기록 → 완료(차이 요약) / 취소(스냅샷 폐기).
// 모든 전이는 새 객체를 반환하며 입력 상태를 변경하지 않는다.

import {
  EXPORT_SNAPSHOT_BASELINE_TITLE,
  EXPORT_SNAPSHOT_ERROR_CODES,
  EXPORT_SNAPSHOT_FORMATS,
  EXPORT_SNAPSHOT_NOTICE_CODES,
  EXPORT_SNAPSHOT_STATE_VERSION,
  EXPORT_SNAPSHOT_STATUS,
  EXPORT_SNAPSHOT_STATUSES,
  EXPORT_SNAPSHOT_TEXT,
} from './constants.mjs';
import { failExportSnapshot } from './errors.mjs';
import { summarizeExportSnapshotDiff } from './diff.mjs';
import {
  createExportSnapshotEncoderAdapter,
  createExportSnapshotPathAdapter,
  createExportSnapshotShortcutAdapter,
  getExportSnapshotPlatformInfo,
  normalizeExportSnapshotPath,
  EXPORT_SNAPSHOT_PATH_STYLES,
  EXPORT_SNAPSHOT_PLATFORM,
} from './platform.mjs';
import { isExportSnapshotPlainObject } from './project-shape.mjs';
import {
  assertExportSnapshot,
  assertExportSnapshotProject,
  captureExportSnapshot,
  resolveExportSnapshotTime,
} from './snapshot.mjs';

function createEditTracker() {
  return {
    occurred: false,
    detected: false,
    count: 0,
    lastEditedAt: null,
    lastEditedAtMs: null,
    lastDescription: null,
    lastDiff: null,
  };
}

export function createExportSnapshotState() {
  return {
    stateVersion: EXPORT_SNAPSHOT_STATE_VERSION,
    status: EXPORT_SNAPSHOT_STATUS.IDLE,
    exportId: null,
    startedAt: null,
    startedAtMs: null,
    snapshot: null,
    exportOptions: null,
    editDuringRender: createEditTracker(),
    diff: null,
    result: null,
    completedAt: null,
    completedAtMs: null,
    cancelledAt: null,
    cancelledAtMs: null,
    cancelReason: null,
    snapshotDiscarded: false,
  };
}

function assertNullableTimeString(value, field) {
  if (value === null) return null;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, `${field} must be null or ISO time string`);
  }
  return value;
}

function assertNullableTimeNumber(value, field) {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, `${field} must be null or non-negative number`);
  }
  return value;
}

function normalizeExportOptions(input, { pathStyle, encoderProfile, shortcutProfile } = {}) {
  if (!isExportSnapshotPlainObject(input)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'exportOptions must be a plain object');
  }
  const format = input.format ?? 'mp4';
  if (!EXPORT_SNAPSHOT_FORMATS.includes(format)) {
    failExportSnapshot(
      EXPORT_SNAPSHOT_ERROR_CODES.INVALID_FORMAT,
      `format must be one of ${EXPORT_SNAPSHOT_FORMATS.join(', ')}`,
    );
  }
  const style = pathStyle ?? input.platform?.pathStyle ?? EXPORT_SNAPSHOT_PATH_STYLES.POSIX;
  createExportSnapshotPathAdapter(style);
  let outputPath = null;
  if (input.outputPath !== undefined && input.outputPath !== null && input.outputPath !== '') {
    outputPath = normalizeExportSnapshotPath(input.outputPath, { pathStyle: style });
  }
  const resolvedEncoderProfile = encoderProfile ?? input.platform?.encoderProfile ?? 'macos';
  const encoderAdapter = createExportSnapshotEncoderAdapter(resolvedEncoderProfile);
  const resolvedShortcutProfile = shortcutProfile ?? input.platform?.shortcutProfile ?? 'macos';
  createExportSnapshotShortcutAdapter(resolvedShortcutProfile);
  if (input.extra !== undefined && input.extra !== null && !isExportSnapshotPlainObject(input.extra)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'exportOptions.extra must be null or plain object');
  }
  return {
    format,
    outputPath,
    encoder: {
      profile: encoderAdapter.profile,
      container: encoderAdapter.container,
      codec: encoderAdapter.codec,
      hardwareAccelerated: encoderAdapter.hardwareAccelerated,
      label: encoderAdapter.label,
      macOnly: encoderAdapter.macOnly,
    },
    platform: {
      target: input.platform?.target ?? EXPORT_SNAPSHOT_PLATFORM.target,
      pathStyle: style,
      encoderProfile: resolvedEncoderProfile,
      shortcutProfile: resolvedShortcutProfile,
    },
    extra: input.extra ? { ...input.extra } : null,
  };
}

function assertExportOptions(options) {
  if (options === null) return null;
  if (!isExportSnapshotPlainObject(options)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'exportOptions must be null or plain object');
  }
  if (!EXPORT_SNAPSHOT_FORMATS.includes(options.format)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_FORMAT, 'invalid exportOptions.format');
  }
  if (options.outputPath !== null && typeof options.outputPath !== 'string') {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_OUTPUT_PATH, 'invalid exportOptions.outputPath');
  }
  if (!isExportSnapshotPlainObject(options.encoder)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'invalid exportOptions.encoder');
  }
  if (!isExportSnapshotPlainObject(options.platform)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'invalid exportOptions.platform');
  }
  if (options.extra !== null && !isExportSnapshotPlainObject(options.extra)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'invalid exportOptions.extra');
  }
  return {
    format: options.format,
    outputPath: options.outputPath,
    encoder: { ...options.encoder },
    platform: { ...options.platform },
    extra: options.extra ? { ...options.extra } : null,
  };
}

function assertEditTracker(tracker) {
  if (!isExportSnapshotPlainObject(tracker)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'editDuringRender must be a plain object');
  }
  if (typeof tracker.occurred !== 'boolean' || typeof tracker.detected !== 'boolean') {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'editDuringRender flags must be boolean');
  }
  if (!Number.isInteger(tracker.count) || tracker.count < 0) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'editDuringRender.count must be a non-negative integer');
  }
  assertNullableTimeString(tracker.lastEditedAt, 'editDuringRender.lastEditedAt');
  assertNullableTimeNumber(tracker.lastEditedAtMs, 'editDuringRender.lastEditedAtMs');
  if (tracker.lastDescription !== null && typeof tracker.lastDescription !== 'string') {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'editDuringRender.lastDescription must be null or string');
  }
  if (tracker.lastDiff !== null && !isExportSnapshotPlainObject(tracker.lastDiff)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'editDuringRender.lastDiff must be null or object');
  }
  return {
    occurred: tracker.occurred,
    detected: tracker.detected,
    count: tracker.count,
    lastEditedAt: tracker.lastEditedAt,
    lastEditedAtMs: tracker.lastEditedAtMs,
    lastDescription: tracker.lastDescription,
    lastDiff: tracker.lastDiff,
  };
}

function assertDiffOrNull(diff, field) {
  if (diff === null) return null;
  if (!isExportSnapshotPlainObject(diff) || typeof diff.changed !== 'boolean') {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, `${field} must be null or diff summary`);
  }
  return diff;
}

function assertResult(result) {
  if (result === null) return null;
  if (!isExportSnapshotPlainObject(result)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'result must be null or plain object');
  }
  if (typeof result.ok !== 'boolean') {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'result.ok must be boolean');
  }
  if (result.outputPath !== null && typeof result.outputPath !== 'string') {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'result.outputPath must be null or string');
  }
  if (typeof result.completedAt !== 'string' || !Number.isFinite(Date.parse(result.completedAt))) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'result.completedAt must be ISO time string');
  }
  if (typeof result.completedAtMs !== 'number' || !Number.isFinite(result.completedAtMs)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'result.completedAtMs must be number');
  }
  if (typeof result.elapsedMs !== 'number' || !Number.isFinite(result.elapsedMs) || result.elapsedMs < 0) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'result.elapsedMs must be non-negative number');
  }
  if (!isExportSnapshotPlainObject(result.diff) || typeof result.diff.changed !== 'boolean') {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'result.diff must be a diff summary');
  }
  return { ...result };
}

export function assertExportSnapshotState(state) {
  if (!isExportSnapshotPlainObject(state)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'state must be a plain object');
  }
  if (state.stateVersion !== EXPORT_SNAPSHOT_STATE_VERSION) {
    failExportSnapshot(
      EXPORT_SNAPSHOT_ERROR_CODES.INVALID_VERSION,
      `stateVersion must be ${EXPORT_SNAPSHOT_STATE_VERSION}`,
    );
  }
  if (!EXPORT_SNAPSHOT_STATUSES.includes(state.status)) {
    failExportSnapshot(
      EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE,
      `status must be one of ${EXPORT_SNAPSHOT_STATUSES.join(', ')}`,
    );
  }
  if (state.exportId !== null && (typeof state.exportId !== 'string' || !state.exportId.trim())) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'exportId must be null or non-empty string');
  }
  assertNullableTimeString(state.startedAt, 'startedAt');
  assertNullableTimeNumber(state.startedAtMs, 'startedAtMs');
  const snapshot = state.snapshot === null ? null : assertExportSnapshot(state.snapshot);
  const exportOptions = assertExportOptions(state.exportOptions);
  const editDuringRender = assertEditTracker(state.editDuringRender);
  const diff = assertDiffOrNull(state.diff, 'diff');
  const result = assertResult(state.result);
  assertNullableTimeString(state.completedAt, 'completedAt');
  assertNullableTimeNumber(state.completedAtMs, 'completedAtMs');
  assertNullableTimeString(state.cancelledAt, 'cancelledAt');
  assertNullableTimeNumber(state.cancelledAtMs, 'cancelledAtMs');
  if (state.cancelReason !== null && typeof state.cancelReason !== 'string') {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'cancelReason must be null or string');
  }
  if (typeof state.snapshotDiscarded !== 'boolean') {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'snapshotDiscarded must be boolean');
  }

  if (state.status === EXPORT_SNAPSHOT_STATUS.IDLE) {
    if (snapshot !== null || result !== null || state.exportId !== null || state.snapshotDiscarded) {
      failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'idle state must not hold snapshot/result');
    }
  } else if (state.status === EXPORT_SNAPSHOT_STATUS.RENDERING) {
    if (snapshot === null || exportOptions === null) {
      failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'rendering state requires snapshot and exportOptions');
    }
    if (result !== null || state.snapshotDiscarded) {
      failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'rendering state must not hold result/discard flag');
    }
  } else if (state.status === EXPORT_SNAPSHOT_STATUS.COMPLETED) {
    if (snapshot === null || exportOptions === null || result === null) {
      failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'completed state requires snapshot, exportOptions, result');
    }
    if (state.snapshotDiscarded) {
      failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'completed state must retain snapshot');
    }
  } else if (state.status === EXPORT_SNAPSHOT_STATUS.CANCELLED) {
    if (snapshot !== null || !state.snapshotDiscarded) {
      failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'cancelled state must discard snapshot');
    }
    if (result !== null) {
      failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'cancelled state must not hold result');
    }
  }

  return {
    stateVersion: state.stateVersion,
    status: state.status,
    exportId: state.exportId,
    startedAt: state.startedAt,
    startedAtMs: state.startedAtMs,
    snapshot,
    exportOptions,
    editDuringRender,
    diff,
    result,
    completedAt: state.completedAt,
    completedAtMs: state.completedAtMs,
    cancelledAt: state.cancelledAt,
    cancelledAtMs: state.cancelledAtMs,
    cancelReason: state.cancelReason,
    snapshotDiscarded: state.snapshotDiscarded,
  };
}

function assertInputObject(input, field = 'input') {
  if (!isExportSnapshotPlainObject(input)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, `${field} must be a plain object`);
  }
  return input;
}

export function startExportSnapshot(state, input = {}) {
  const s = assertExportSnapshotState(state);
  const opts = assertInputObject(input);
  if (s.status === EXPORT_SNAPSHOT_STATUS.RENDERING) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TRANSITION, 'cannot start export while rendering');
  }
  const snapshot = captureExportSnapshot({
    project: opts.project,
    exportId: opts.exportId,
    now: opts.now,
  });
  const exportOptions = normalizeExportOptions(
    {
      format: opts.format ?? 'mp4',
      outputPath: opts.outputPath,
      extra: opts.options ?? null,
      platform: {
        pathStyle: opts.pathStyle ?? EXPORT_SNAPSHOT_PATH_STYLES.POSIX,
        encoderProfile: opts.encoderProfile ?? 'macos',
        shortcutProfile: opts.shortcutProfile ?? 'macos',
      },
    },
    {
      pathStyle: opts.pathStyle ?? EXPORT_SNAPSHOT_PATH_STYLES.POSIX,
      encoderProfile: opts.encoderProfile ?? 'macos',
      shortcutProfile: opts.shortcutProfile ?? 'macos',
    },
  );
  const next = {
    ...createExportSnapshotState(),
    status: EXPORT_SNAPSHOT_STATUS.RENDERING,
    exportId: snapshot.exportId,
    startedAt: snapshot.startedAt,
    startedAtMs: snapshot.startedAtMs,
    snapshot,
    exportOptions,
  };
  return assertExportSnapshotState(next);
}

export function noteExportSnapshotEdit(state, input = {}) {
  const s = assertExportSnapshotState(state);
  const opts = assertInputObject(input);
  if (s.status !== EXPORT_SNAPSHOT_STATUS.RENDERING) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TRANSITION, 'edit can only be recorded while rendering');
  }
  const project = assertExportSnapshotProject(opts.project);
  const now = resolveExportSnapshotTime(opts.now);
  let description = null;
  if (opts.description !== undefined && opts.description !== null) {
    if (typeof opts.description !== 'string') {
      failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_DESCRIPTION, 'description must be a string');
    }
    description = opts.description.trim() || null;
  }
  const diff = summarizeExportSnapshotDiff(s.snapshot.project, project);
  const prev = s.editDuringRender;
  const editDuringRender = {
    occurred: prev.occurred || diff.changed,
    detected: diff.changed,
    count: diff.changed ? prev.count + 1 : prev.count,
    lastEditedAt: diff.changed ? now.iso : prev.lastEditedAt,
    lastEditedAtMs: diff.changed ? now.atMs : prev.lastEditedAtMs,
    lastDescription: diff.changed ? description : prev.lastDescription,
    lastDiff: diff,
  };
  return assertExportSnapshotState({
    ...s,
    editDuringRender,
    diff,
  });
}

export function completeExportSnapshot(state, input = {}) {
  const s = assertExportSnapshotState(state);
  const opts = assertInputObject(input);
  if (s.status !== EXPORT_SNAPSHOT_STATUS.RENDERING) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TRANSITION, 'complete requires rendering state');
  }
  const now = resolveExportSnapshotTime(opts.now);
  let diff;
  if (opts.currentProject !== undefined && opts.currentProject !== null) {
    const currentProject = assertExportSnapshotProject(opts.currentProject);
    diff = summarizeExportSnapshotDiff(s.snapshot.project, currentProject);
  } else if (s.editDuringRender.lastDiff) {
    diff = s.editDuringRender.lastDiff;
  } else {
    diff = summarizeExportSnapshotDiff(s.snapshot.project, s.snapshot.project);
  }
  const prev = s.editDuringRender;
  const editDuringRender = {
    occurred: prev.occurred || diff.changed,
    detected: diff.changed,
    count: prev.occurred ? prev.count : diff.changed ? prev.count + 1 : prev.count,
    lastEditedAt: prev.lastEditedAt,
    lastEditedAtMs: prev.lastEditedAtMs,
    lastDescription: prev.lastDescription,
    lastDiff: diff,
  };
  const pathStyle = s.exportOptions.platform.pathStyle;
  let outputPath = s.exportOptions.outputPath;
  if (opts.outputPath !== undefined && opts.outputPath !== null && opts.outputPath !== '') {
    outputPath = normalizeExportSnapshotPath(opts.outputPath, { pathStyle });
  }
  const elapsedMs = Math.max(0, now.atMs - s.startedAtMs);
  const result = {
    ok: opts.ok === undefined ? true : Boolean(opts.ok),
    outputPath,
    completedAt: now.iso,
    completedAtMs: now.atMs,
    elapsedMs,
    snapshotVersion: s.snapshot.snapshotVersion,
    snapshotId: s.snapshot.snapshotId,
    currentFingerprint: diff.fingerprints.current,
    diff,
  };
  const next = {
    ...s,
    status: EXPORT_SNAPSHOT_STATUS.COMPLETED,
    editDuringRender,
    diff,
    result,
    completedAt: now.iso,
    completedAtMs: now.atMs,
  };
  return assertExportSnapshotState(next);
}

export function cancelExportSnapshot(state, input = {}) {
  const s = assertExportSnapshotState(state);
  const opts = assertInputObject(input);
  if (s.status !== EXPORT_SNAPSHOT_STATUS.RENDERING) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TRANSITION, 'cancel requires rendering state');
  }
  const now = resolveExportSnapshotTime(opts.now);
  let reason = null;
  if (opts.reason !== undefined && opts.reason !== null) {
    if (typeof opts.reason !== 'string') {
      failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_DESCRIPTION, 'reason must be a string');
    }
    reason = opts.reason.trim() || null;
  }
  const prev = s.editDuringRender;
  const next = {
    ...s,
    status: EXPORT_SNAPSHOT_STATUS.CANCELLED,
    snapshot: null,
    snapshotDiscarded: true,
    diff: null,
    result: null,
    cancelledAt: now.iso,
    cancelledAtMs: now.atMs,
    cancelReason: reason,
    editDuringRender: {
      ...prev,
      detected: false,
      lastDiff: null,
    },
  };
  return assertExportSnapshotState(next);
}

export function dismissExportSnapshot(state, input = {}) {
  const s = assertExportSnapshotState(state);
  const opts = assertInputObject(input);
  if (opts.now !== undefined) resolveExportSnapshotTime(opts.now);
  if (s.status === EXPORT_SNAPSHOT_STATUS.RENDERING) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_TRANSITION, 'cannot dismiss while rendering');
  }
  if (s.status === EXPORT_SNAPSHOT_STATUS.IDLE) return createExportSnapshotState();
  return createExportSnapshotState();
}

export function compareExportSnapshotStateWithProject(state, currentProject) {
  const s = assertExportSnapshotState(state);
  if (s.snapshot === null) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_STATE, 'no snapshot to compare');
  }
  const project = assertExportSnapshotProject(currentProject);
  return summarizeExportSnapshotDiff(s.snapshot.project, project);
}

function buildNotice(s, effectiveDiff) {
  if (s.status === EXPORT_SNAPSHOT_STATUS.IDLE) {
    return {
      active: false,
      code: EXPORT_SNAPSHOT_NOTICE_CODES.IDLE,
      tone: 'neutral',
      title: EXPORT_SNAPSHOT_TEXT.idleTitle,
      message: EXPORT_SNAPSHOT_TEXT.idleMessage,
      detail: null,
    };
  }
  if (s.status === EXPORT_SNAPSHOT_STATUS.RENDERING) {
    if (s.editDuringRender.occurred) {
      return {
        active: true,
        code: EXPORT_SNAPSHOT_NOTICE_CODES.BASELINE,
        tone: 'warning',
        title: EXPORT_SNAPSHOT_BASELINE_TITLE,
        message: EXPORT_SNAPSHOT_TEXT.baselineMessage,
        detail: effectiveDiff ? effectiveDiff.summaryText : null,
      };
    }
    return {
      active: false,
      code: EXPORT_SNAPSHOT_NOTICE_CODES.LOCKED,
      tone: 'info',
      title: EXPORT_SNAPSHOT_TEXT.lockedTitle,
      message: EXPORT_SNAPSHOT_TEXT.lockedMessage,
      detail: `스냅샷 v${s.snapshot.snapshotVersion} · 시작 ${s.snapshot.startedAt}`,
    };
  }
  if (s.status === EXPORT_SNAPSHOT_STATUS.COMPLETED) {
    const changed = effectiveDiff ? effectiveDiff.changed : false;
    if (changed) {
      return {
        active: true,
        code: EXPORT_SNAPSHOT_NOTICE_CODES.DIFF_SUMMARY,
        tone: 'warning',
        title: EXPORT_SNAPSHOT_TEXT.diffTitle,
        message: `출력 완료 후 프로젝트가 스냅샷과 달라졌습니다: ${effectiveDiff.summaryText}`,
        detail: effectiveDiff.summaryText,
      };
    }
    return {
      active: false,
      code: EXPORT_SNAPSHOT_NOTICE_CODES.COMPLETED,
      tone: 'success',
      title: EXPORT_SNAPSHOT_TEXT.completedTitle,
      message: EXPORT_SNAPSHOT_TEXT.completedMessage,
      detail: EXPORT_SNAPSHOT_TEXT.noChanges,
    };
  }
  return {
    active: false,
    code: EXPORT_SNAPSHOT_NOTICE_CODES.CANCELLED,
    tone: 'neutral',
    title: EXPORT_SNAPSHOT_TEXT.cancelledTitle,
    message: EXPORT_SNAPSHOT_TEXT.cancelledMessage,
    detail: s.cancelReason,
  };
}

export function getExportSnapshotUi(state, options = {}) {
  const s = assertExportSnapshotState(state);
  const opts = isExportSnapshotPlainObject(options) ? options : {};
  const now = opts.now === undefined ? null : resolveExportSnapshotTime(opts.now);
  let liveDiff = null;
  if (opts.currentProject !== undefined && opts.currentProject !== null && s.snapshot !== null) {
    const currentProject = assertExportSnapshotProject(opts.currentProject);
    liveDiff = summarizeExportSnapshotDiff(s.snapshot.project, currentProject);
  }
  const effectiveDiff =
    liveDiff ??
    (s.result ? s.result.diff : null) ??
    s.diff ??
    (s.editDuringRender ? s.editDuringRender.lastDiff : null) ??
    null;
  const shortcutProfile = s.exportOptions?.platform?.shortcutProfile ?? 'macos';
  const shortcutAdapter = createExportSnapshotShortcutAdapter(shortcutProfile);
  let elapsedMs = null;
  if (s.status === EXPORT_SNAPSHOT_STATUS.COMPLETED && s.result) {
    elapsedMs = s.result.elapsedMs;
  } else if (now !== null && s.startedAtMs !== null) {
    elapsedMs = Math.max(0, now.atMs - s.startedAtMs);
  }
  const snapshotView = s.snapshot
    ? {
        snapshotVersion: s.snapshot.snapshotVersion,
        snapshotId: s.snapshot.snapshotId,
        exportId: s.snapshot.exportId,
        startedAt: s.snapshot.startedAt,
        startedAtMs: s.snapshot.startedAtMs,
        projectId: s.snapshot.projectId,
        projectRevision: s.snapshot.projectRevision,
        fingerprint: s.snapshot.fingerprint,
        stats: { ...s.snapshot.stats },
      }
    : null;
  return {
    stateVersion: s.stateVersion,
    status: s.status,
    isIdle: s.status === EXPORT_SNAPSHOT_STATUS.IDLE,
    isRendering: s.status === EXPORT_SNAPSHOT_STATUS.RENDERING,
    isCompleted: s.status === EXPORT_SNAPSHOT_STATUS.COMPLETED,
    isCancelled: s.status === EXPORT_SNAPSHOT_STATUS.CANCELLED,
    exportId: s.exportId,
    startedAt: s.startedAt,
    startedAtMs: s.startedAtMs,
    elapsedMs,
    snapshot: snapshotView,
    hasSnapshot: s.snapshot !== null,
    snapshotLocked: s.status === EXPORT_SNAPSHOT_STATUS.RENDERING,
    editAllowed: true,
    timelineEditable: true,
    editDuringRender: {
      occurred: s.editDuringRender.occurred,
      detected: s.editDuringRender.detected,
      count: s.editDuringRender.count,
      lastEditedAt: s.editDuringRender.lastEditedAt,
      lastEditedAtMs: s.editDuringRender.lastEditedAtMs,
      lastDescription: s.editDuringRender.lastDescription,
    },
    notice: buildNotice(s, effectiveDiff),
    diff: effectiveDiff,
    diffSummary: effectiveDiff ? effectiveDiff.summaryText : null,
    result: s.result
      ? {
          ok: s.result.ok,
          outputPath: s.result.outputPath,
          completedAt: s.result.completedAt,
          completedAtMs: s.result.completedAtMs,
          elapsedMs: s.result.elapsedMs,
          snapshotVersion: s.result.snapshotVersion,
          snapshotId: s.result.snapshotId,
          currentFingerprint: s.result.currentFingerprint,
          diff: effectiveDiff ?? s.result.diff,
        }
      : null,
    snapshotDiscarded: s.snapshotDiscarded,
    cancelledAt: s.cancelledAt,
    cancelledAtMs: s.cancelledAtMs,
    cancelReason: s.cancelReason,
    exportOptions: s.exportOptions
      ? {
          format: s.exportOptions.format,
          outputPath: s.exportOptions.outputPath,
          encoder: { ...s.exportOptions.encoder },
          platform: { ...s.exportOptions.platform },
          extra: s.exportOptions.extra ? { ...s.exportOptions.extra } : null,
        }
      : null,
    shortcuts: {
      profile: shortcutAdapter.profile,
      modifier: shortcutAdapter.modifier,
      keys: { ...shortcutAdapter.keys },
      labels: { ...shortcutAdapter.labels },
    },
    platform: getExportSnapshotPlatformInfo(),
  };
}

export function queryExportSnapshotState(state, options = {}) {
  return getExportSnapshotUi(state, options);
}

export function serializeExportSnapshotState(state) {
  return JSON.stringify(assertExportSnapshotState(state));
}

export function deserializeExportSnapshotState(json) {
  if (typeof json !== 'string') {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_SERIALIZED, 'serialized state must be a string');
  }
  let raw;
  try {
    raw = JSON.parse(json);
  } catch {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_SERIALIZED, 'serialized state is not valid JSON');
  }
  return assertExportSnapshotState(raw);
}
