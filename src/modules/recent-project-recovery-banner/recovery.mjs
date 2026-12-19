import { RecentRecoveryError } from './errors.mjs';
import { getPlatformAdapter } from './platform.mjs';
import { parseTimestampMs, toIsoString } from './time.mjs';

export const RECOVERY_STATUSES = Object.freeze({
  NONE: 'none',
  AVAILABLE: 'available',
  NOT_NEWER: 'not-newer',
});

export const RECOVERY_REASONS = Object.freeze({
  NO_RECOVERY: 'no-recovery',
  NEWER_THAN_ORIGINAL: 'newer-than-original',
  ORIGINAL_MISSING: 'original-missing',
  NOT_NEWER_THAN_ORIGINAL: 'not-newer-than-original',
});

export const RECOVERY_CHOICES = Object.freeze({
  RECOVER: 'recover',
  OPEN_ORIGINAL: 'open-original',
  DISCARD: 'discard',
});

export const RECOVERY_CHOICE_VALUES = Object.freeze(Object.values(RECOVERY_CHOICES));

export const RECOVERY_ICONS = Object.freeze({
  BANNER: 'history',
  CLOCK: 'clock',
  WARNING: 'alert-triangle',
  RECOVER: 'rotate-ccw',
  OPEN_ORIGINAL: 'folder-open',
  DISCARD: 'trash-2',
  DISMISS: 'x',
});

/**
 * 선택지 계약. 세 선택 모두 배너를 닫고 같은 복구 지점을 다시 표시하지 않는다.
 */
export const RECOVERY_CHOICE_RULES = Object.freeze({
  recover: Object.freeze({
    effectType: 'open-recovered-project',
    opens: 'recovered',
    clearsRecovery: true,
    icon: RECOVERY_ICONS.RECOVER,
    requiresAvailable: true,
  }),
  'open-original': Object.freeze({
    effectType: 'open-original-project',
    opens: 'original',
    clearsRecovery: true,
    icon: RECOVERY_ICONS.OPEN_ORIGINAL,
    requiresAvailable: false,
  }),
  discard: Object.freeze({
    effectType: 'discard-recovery-snapshot',
    opens: null,
    clearsRecovery: true,
    icon: RECOVERY_ICONS.DISCARD,
    requiresAvailable: false,
  }),
});

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;

function emptyCandidate() {
  return {
    present: false,
    key: null,
    projectPath: null,
    projectPathKey: null,
    snapshotId: null,
    status: RECOVERY_STATUSES.NONE,
    available: false,
    isNewerThanOriginal: false,
    originalMissing: false,
    reason: RECOVERY_REASONS.NO_RECOVERY,
    recoverySavedAt: null,
    recoverySavedAtMs: null,
    recoverySavedAtDisplay: null,
    originalPath: null,
    originalPathKey: null,
    originalUpdatedAt: null,
    originalUpdatedAtMs: null,
    originalUpdatedAtDisplay: null,
  };
}

export function buildRecoveryKey({ projectPath, savedAtMs }, { platform = 'darwin' } = {}) {
  const adapter = getPlatformAdapter(platform);
  const projectPathKey = adapter.pathKey(projectPath);
  const ms = parseTimestampMs(savedAtMs, 'savedAtMs');
  return `recovery:${projectPathKey}:${ms}`;
}

/**
 * 복구 지점 시각과 원본 파일 시각을 비교해 자동복구 배너 후보를 판정한다.
 * - 복구 지점이 원본보다 엄격히 최신이면 available(status 'available', reason 'newer-than-original').
 * - 원본 파일이 없으면 exists:false 또는 original 없음 → available(reason 'original-missing').
 * - 복구 지점이 원본과 같거나 더 오래되면 available=false(status 'not-newer').
 */
export function evaluateRecoveryCandidate(
  { recovery = null, original = null } = {},
  { platform = 'darwin', timeZone } = {},
) {
  const adapter = getPlatformAdapter(platform);
  if (recovery === null || recovery === undefined) return emptyCandidate();
  if (!isObject(recovery)) {
    throw new RecentRecoveryError('INVALID_INPUT', 'recovery must be an object or null');
  }

  const rawProjectPath = isNonEmptyString(recovery.projectPath)
    ? recovery.projectPath
    : recovery.path;
  if (!isNonEmptyString(rawProjectPath)) {
    throw new RecentRecoveryError(
      'INVALID_INPUT',
      'recovery.projectPath must be a non-empty string',
    );
  }
  if (
    recovery.snapshotId !== undefined &&
    recovery.snapshotId !== null &&
    !isNonEmptyString(recovery.snapshotId)
  ) {
    throw new RecentRecoveryError(
      'INVALID_INPUT',
      'recovery.snapshotId must be a non-empty string or null',
    );
  }
  const savedAtMs = parseTimestampMs(recovery.savedAt, 'recovery.savedAt');
  const projectPath = adapter.normalizePath(rawProjectPath);
  const projectPathKey = adapter.pathKey(projectPath);
  const snapshotId = isNonEmptyString(recovery.snapshotId) ? recovery.snapshotId.trim() : null;

  let originalMissing = false;
  let originalPath = projectPath;
  let originalPathKey = projectPathKey;
  let originalUpdatedAtMs = null;

  if (original === null || original === undefined) {
    originalMissing = true;
  } else {
    if (!isObject(original)) {
      throw new RecentRecoveryError('INVALID_INPUT', 'original must be an object or null');
    }
    if (original.exists !== undefined && typeof original.exists !== 'boolean') {
      throw new RecentRecoveryError('INVALID_INPUT', 'original.exists must be a boolean');
    }
    if (isNonEmptyString(original.path)) {
      originalPath = adapter.normalizePath(original.path);
      originalPathKey = adapter.pathKey(originalPath);
    }
    if (original.exists === false) {
      originalMissing = true;
    } else if (original.updatedAt === null || original.updatedAt === undefined) {
      if (original.exists === true) {
        throw new RecentRecoveryError(
          'INVALID_INPUT',
          'original.updatedAt is required when original.exists is true',
        );
      }
      originalMissing = true;
    } else {
      originalUpdatedAtMs = parseTimestampMs(original.updatedAt, 'original.updatedAt');
    }
  }

  const isNewerThanOriginal = originalMissing ? true : savedAtMs > originalUpdatedAtMs;
  const available = isNewerThanOriginal;
  const status = available ? RECOVERY_STATUSES.AVAILABLE : RECOVERY_STATUSES.NOT_NEWER;
  const reason = originalMissing
    ? RECOVERY_REASONS.ORIGINAL_MISSING
    : isNewerThanOriginal
      ? RECOVERY_REASONS.NEWER_THAN_ORIGINAL
      : RECOVERY_REASONS.NOT_NEWER_THAN_ORIGINAL;

  return {
    present: true,
    key: `recovery:${projectPathKey}:${savedAtMs}`,
    projectPath,
    projectPathKey,
    snapshotId,
    status,
    available,
    isNewerThanOriginal,
    originalMissing,
    reason,
    recoverySavedAt: toIsoString(savedAtMs),
    recoverySavedAtMs: savedAtMs,
    recoverySavedAtDisplay: adapter.formatDateTime(savedAtMs, timeZone),
    originalPath,
    originalPathKey,
    originalUpdatedAt: originalUpdatedAtMs === null ? null : toIsoString(originalUpdatedAtMs),
    originalUpdatedAtMs,
    originalUpdatedAtDisplay:
      originalUpdatedAtMs === null
        ? null
        : adapter.formatDateTime(originalUpdatedAtMs, timeZone),
  };
}
