/**
 * 입력 스키마 검증과 정규화 (의존성 없는 순수 ESM 모듈).
 * 모든 오류 메시지는 한국어이며, 경로(path)와 함께 반환한다.
 */

export const CHUNK_STATUSES = Object.freeze(['completed', 'failed', 'pending']);

export const DEFAULT_POLICY = Object.freeze({
  maxRetries: 2,
  reuse: Object.freeze({
    requireTimelineHashMatch: true,
    requirePresetHashMatch: true,
    requireChecksum: true,
  }),
  lowCompletionThreshold: 0.5,
  backoffBaseSeconds: 15,
  backoffMaxSeconds: 300,
  repeatFailureThreshold: 2,
});

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isInteger(value) {
  return typeof value === 'number' && Number.isInteger(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function pushError(errors, path, message) {
  errors.push({ path, message });
}

/**
 * 작업(job) 스키마를 검증한다.
 * @param {unknown} job
 * @returns {{valid: boolean, errors: Array<{path: string, message: string}>}}
 */
export function validateJob(job) {
  const errors = [];
  if (!isPlainObject(job)) {
    pushError(errors, 'job', '작업(job)은 객체여야 합니다.');
    return { valid: false, errors };
  }

  if (!isNonEmptyString(job.jobId)) {
    pushError(errors, 'job.jobId', '작업 ID는 비어 있지 않은 문자열이어야 합니다.');
  }
  if (!isNonEmptyString(job.timelineHash)) {
    pushError(errors, 'job.timelineHash', '타임라인 해시는 비어 있지 않은 문자열이어야 합니다.');
  }
  if (!isNonEmptyString(job.presetHash)) {
    pushError(errors, 'job.presetHash', '프리셋 해시는 비어 있지 않은 문자열이어야 합니다.');
  }
  if (!isInteger(job.totalFrames) || job.totalFrames < 1) {
    pushError(errors, 'job.totalFrames', '전체 프레임 수는 1 이상의 정수여야 합니다.');
  }
  if (!isFiniteNumber(job.elapsedMs) || job.elapsedMs < 0) {
    pushError(errors, 'job.elapsedMs', '경과 시간은 0 이상의 유한한 숫자여야 합니다.');
  }
  if (job.failureCode !== undefined && job.failureCode !== null && !isNonEmptyString(job.failureCode)) {
    pushError(errors, 'job.failureCode', '실패 사유 코드는 비어 있지 않은 문자열이거나 null이어야 합니다.');
  }
  if (job.checksumManifest !== undefined) {
    if (!isPlainObject(job.checksumManifest)) {
      pushError(errors, 'job.checksumManifest', '체크섬 목록(checksumManifest)은 객체여야 합니다.');
    } else {
      for (const [key, value] of Object.entries(job.checksumManifest)) {
        if (!isNonEmptyString(key) || !isNonEmptyString(value)) {
          pushError(
            errors,
            `job.checksumManifest.${key}`,
            '체크섬 목록의 각 항목은 비어 있지 않은 문자열이어야 합니다.',
          );
        }
      }
    }
  }

  if (!Array.isArray(job.chunks) || job.chunks.length === 0) {
    pushError(errors, 'job.chunks', '구간 목록은 비어 있지 않은 배열이어야 합니다.');
    return { valid: errors.length === 0, errors };
  }

  const seenIds = new Map();
  for (let index = 0; index < job.chunks.length; index += 1) {
    const chunk = job.chunks[index];
    const base = `job.chunks[${index}]`;
    if (!isPlainObject(chunk)) {
      pushError(errors, base, '구간은 객체여야 합니다.');
      continue;
    }
    if (!isNonEmptyString(chunk.chunkId)) {
      pushError(errors, `${base}.chunkId`, '구간 ID는 비어 있지 않은 문자열이어야 합니다.');
    } else if (seenIds.has(chunk.chunkId)) {
      pushError(
        errors,
        `${base}.chunkId`,
        `구간 ID '${chunk.chunkId}'가 중복되었습니다. (첫 위치: job.chunks[${seenIds.get(chunk.chunkId)}])`,
      );
    } else {
      seenIds.set(chunk.chunkId, index);
    }
    if (!isInteger(chunk.startFrame) || chunk.startFrame < 0) {
      pushError(errors, `${base}.startFrame`, '시작 프레임은 0 이상의 정수여야 합니다.');
    }
    if (!isInteger(chunk.endFrame)) {
      pushError(errors, `${base}.endFrame`, '끝 프레임은 정수여야 합니다.');
    } else if (isInteger(chunk.startFrame) && chunk.endFrame <= chunk.startFrame) {
      pushError(errors, `${base}.endFrame`, '끝 프레임은 시작 프레임보다 커야 합니다.');
    }
    if (!CHUNK_STATUSES.includes(chunk.status)) {
      pushError(
        errors,
        `${base}.status`,
        `구간 상태는 ${CHUNK_STATUSES.join(', ')} 중 하나여야 합니다.`,
      );
    }
    if (chunk.checksum !== null && !isNonEmptyString(chunk.checksum)) {
      pushError(errors, `${base}.checksum`, '체크섬은 비어 있지 않은 문자열이거나 null이어야 합니다.');
    }
    if (!isInteger(chunk.attempts) || chunk.attempts < 0) {
      pushError(errors, `${base}.attempts`, '시도 횟수는 0 이상의 정수여야 합니다.');
    }
    for (const key of ['failureCode', 'timelineHash', 'presetHash']) {
      const value = chunk[key];
      if (value !== undefined && value !== null && !isNonEmptyString(value)) {
        pushError(errors, `${base}.${key}`, `${key}는 비어 있지 않은 문자열이거나 null이어야 합니다.`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * 정책(policy) 스키마를 검증한다. 누락된 필드는 기본값으로 간주한다.
 * @param {unknown} policy
 * @returns {{valid: boolean, errors: Array<{path: string, message: string}>}}
 */
export function validatePolicy(policy) {
  const errors = [];
  if (policy === undefined) {
    return { valid: true, errors };
  }
  if (!isPlainObject(policy)) {
    pushError(errors, 'policy', '정책(policy)은 객체여야 합니다.');
    return { valid: false, errors };
  }

  if (policy.maxRetries !== undefined && (!isInteger(policy.maxRetries) || policy.maxRetries < 0)) {
    pushError(errors, 'policy.maxRetries', '최대 재시도 횟수는 0 이상의 정수여야 합니다.');
  }

  if (policy.reuse !== undefined) {
    if (!isPlainObject(policy.reuse)) {
      pushError(errors, 'policy.reuse', '재사용 허용 조건(reuse)은 객체여야 합니다.');
    } else {
      for (const key of ['requireTimelineHashMatch', 'requirePresetHashMatch', 'requireChecksum']) {
        if (policy.reuse[key] !== undefined && typeof policy.reuse[key] !== 'boolean') {
          pushError(errors, `policy.reuse.${key}`, `${key}는 불리언이어야 합니다.`);
        }
      }
    }
  }

  if (
    policy.lowCompletionThreshold !== undefined &&
    (!isFiniteNumber(policy.lowCompletionThreshold) ||
      policy.lowCompletionThreshold < 0 ||
      policy.lowCompletionThreshold > 1)
  ) {
    pushError(
      errors,
      'policy.lowCompletionThreshold',
      '완료 구간 비율 기준값은 0 이상 1 이하의 숫자여야 합니다.',
    );
  }
  if (
    policy.backoffBaseSeconds !== undefined &&
    (!isFiniteNumber(policy.backoffBaseSeconds) || policy.backoffBaseSeconds < 0)
  ) {
    pushError(errors, 'policy.backoffBaseSeconds', '백오프 기본값은 0 이상의 숫자여야 합니다.');
  }
  if (
    policy.backoffMaxSeconds !== undefined &&
    (!isFiniteNumber(policy.backoffMaxSeconds) || policy.backoffMaxSeconds < 0)
  ) {
    pushError(errors, 'policy.backoffMaxSeconds', '백오프 최댓값은 0 이상의 숫자여야 합니다.');
  }
  const baseValid =
    policy.backoffBaseSeconds === undefined ||
    (isFiniteNumber(policy.backoffBaseSeconds) && policy.backoffBaseSeconds >= 0);
  const maxValid =
    policy.backoffMaxSeconds === undefined ||
    (isFiniteNumber(policy.backoffMaxSeconds) && policy.backoffMaxSeconds >= 0);
  if (baseValid && maxValid) {
    const effectiveBase =
      policy.backoffBaseSeconds === undefined
        ? DEFAULT_POLICY.backoffBaseSeconds
        : policy.backoffBaseSeconds;
    const effectiveMax =
      policy.backoffMaxSeconds === undefined
        ? DEFAULT_POLICY.backoffMaxSeconds
        : policy.backoffMaxSeconds;
    if (effectiveMax < effectiveBase) {
      pushError(
        errors,
        'policy.backoffMaxSeconds',
        '백오프 최댓값은 백오프 기본값보다 크거나 같아야 합니다.',
      );
    }
  }
  if (
    policy.repeatFailureThreshold !== undefined &&
    (!isInteger(policy.repeatFailureThreshold) || policy.repeatFailureThreshold < 1)
  ) {
    pushError(
      errors,
      'policy.repeatFailureThreshold',
      '반복 실패 경고 기준 횟수는 1 이상의 정수여야 합니다.',
    );
  }

  return { valid: errors.length === 0, errors };
}

/**
 * 정책에 기본값을 채워 정규화한다.
 * @param {Record<string, any>|undefined} policy
 */
export function normalizePolicy(policy = {}) {
  const source = isPlainObject(policy) ? policy : {};
  const reuse = isPlainObject(source.reuse) ? source.reuse : {};
  return {
    maxRetries: source.maxRetries ?? DEFAULT_POLICY.maxRetries,
    reuse: {
      requireTimelineHashMatch:
        reuse.requireTimelineHashMatch ?? DEFAULT_POLICY.reuse.requireTimelineHashMatch,
      requirePresetHashMatch:
        reuse.requirePresetHashMatch ?? DEFAULT_POLICY.reuse.requirePresetHashMatch,
      requireChecksum: reuse.requireChecksum ?? DEFAULT_POLICY.reuse.requireChecksum,
    },
    lowCompletionThreshold: source.lowCompletionThreshold ?? DEFAULT_POLICY.lowCompletionThreshold,
    backoffBaseSeconds: source.backoffBaseSeconds ?? DEFAULT_POLICY.backoffBaseSeconds,
    backoffMaxSeconds: source.backoffMaxSeconds ?? DEFAULT_POLICY.backoffMaxSeconds,
    repeatFailureThreshold:
      source.repeatFailureThreshold ?? DEFAULT_POLICY.repeatFailureThreshold,
  };
}

/**
 * 작업을 정규화한다(검증 통과 후 사용).
 * @param {Record<string, any>} job
 */
export function normalizeJob(job) {
  return {
    jobId: job.jobId,
    timelineHash: job.timelineHash,
    presetHash: job.presetHash,
    totalFrames: job.totalFrames,
    elapsedMs: job.elapsedMs,
    failureCode: job.failureCode ?? null,
    checksumManifest: job.checksumManifest ?? {},
    chunks: Array.from(job.chunks, (chunk) => {
      const source = isPlainObject(chunk) ? chunk : {};
      return {
        chunkId: source.chunkId,
        startFrame: source.startFrame,
        endFrame: source.endFrame,
        status: source.status,
        checksum: source.checksum ?? null,
        attempts: source.attempts,
        failureCode: source.failureCode ?? null,
        timelineHash: source.timelineHash ?? null,
        presetHash: source.presetHash ?? null,
      };
    }),
  };
}

/**
 * 작업+정책 입력을 검증하고 정규화된 값을 반환한다.
 * @param {{job: unknown, policy?: unknown}} input
 */
export function validateInput(input) {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: [{ path: 'input', message: '입력은 { job, policy } 형태의 객체여야 합니다.' }],
    };
  }
  const jobResult = validateJob(input.job);
  const policyResult = validatePolicy(input.policy);
  const errors = [...jobResult.errors, ...policyResult.errors];
  if (errors.length > 0) {
    return { valid: false, errors };
  }
  return {
    valid: true,
    errors: [],
    normalized: {
      job: normalizeJob(input.job),
      policy: normalizePolicy(input.policy),
    },
  };
}

export class ExportRecoveryValidationError extends Error {
  constructor(errors) {
    const lines = errors.map((error) => `${error.path}: ${error.message}`);
    super(`내보내기 작업 입력이 올바르지 않습니다.\n- ${lines.join('\n- ')}`);
    this.name = 'ExportRecoveryValidationError';
    this.errors = errors;
  }
}
