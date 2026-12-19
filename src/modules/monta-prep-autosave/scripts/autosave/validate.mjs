import {
  DEFAULT_POLICY,
  DEFAULT_SUPPORTED_SCHEMA_VERSIONS,
} from './constants.mjs';

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validatePolicy(policy) {
  if (policy === undefined || policy === null) {
    return { ...DEFAULT_POLICY };
  }
  if (!isPlainObject(policy)) {
    throw new Error('policy는 객체여야 합니다.');
  }
  const keepRecent = policy.keepRecent ?? DEFAULT_POLICY.keepRecent;
  const minIntervalMinutes =
    policy.minIntervalMinutes ?? DEFAULT_POLICY.minIntervalMinutes;

  if (!Number.isInteger(keepRecent) || keepRecent < 1) {
    throw new Error('policy.keepRecent는 1 이상의 정수여야 합니다.');
  }
  if (
    typeof minIntervalMinutes !== 'number' ||
    !Number.isFinite(minIntervalMinutes) ||
    minIntervalMinutes < 0
  ) {
    throw new Error('policy.minIntervalMinutes는 0 이상의 유한한 숫자여야 합니다.');
  }
  return { keepRecent, minIntervalMinutes };
}

function validateSupportedSchemaVersions(versions) {
  if (versions === undefined || versions === null) {
    return [...DEFAULT_SUPPORTED_SCHEMA_VERSIONS];
  }
  if (!Array.isArray(versions) || versions.length === 0) {
    throw new Error('supportedSchemaVersions는 비어 있지 않은 정수 배열이어야 합니다.');
  }
  for (const version of versions) {
    if (!Number.isInteger(version) || version < 1) {
      throw new Error('supportedSchemaVersions의 각 값은 1 이상의 정수여야 합니다.');
    }
  }
  return [...new Set(versions)];
}

function validateLastManualSaveRevision(value) {
  if (value === undefined || value === null) return null;
  if (!Number.isInteger(value) || value < 0) {
    throw new Error('lastManualSaveRevision은 0 이상의 정수 또는 null이어야 합니다.');
  }
  return value;
}

/**
 * 입력을 내부 정규화 형식으로 변환한다.
 * 스냅샷 배열 또는 { snapshots, policy, supportedSchemaVersions, lastManualSaveRevision } 객체를 받는다.
 * 최상위 구조 오류만 throw하고, 개별 스냅샷 오류는 integrity 단계에서 수집한다.
 */
export function normalizeInput(rawInput) {
  let snapshots;
  let policyRaw;
  let supportedRaw;
  let manualRaw;
  let projectId = null;

  if (Array.isArray(rawInput)) {
    snapshots = rawInput;
  } else if (isPlainObject(rawInput)) {
    if (!Array.isArray(rawInput.snapshots)) {
      throw new Error('입력 객체에는 snapshots 배열이 필요합니다.');
    }
    snapshots = rawInput.snapshots;
    policyRaw = rawInput.policy;
    supportedRaw = rawInput.supportedSchemaVersions;
    manualRaw = rawInput.lastManualSaveRevision;
    if (rawInput.projectId !== undefined && rawInput.projectId !== null) {
      if (typeof rawInput.projectId !== 'string') {
        throw new Error('projectId는 문자열이어야 합니다.');
      }
      projectId = rawInput.projectId;
    }
  } else {
    throw new Error('입력은 스냅샷 배열 또는 snapshots 배열을 가진 객체여야 합니다.');
  }

  return {
    projectId,
    snapshots: [...snapshots],
    policy: validatePolicy(policyRaw),
    supportedSchemaVersions: validateSupportedSchemaVersions(supportedRaw),
    lastManualSaveRevision: validateLastManualSaveRevision(manualRaw),
  };
}
