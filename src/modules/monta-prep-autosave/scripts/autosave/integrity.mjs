import { MESSAGES, REASON } from './constants.mjs';

const ISO_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|([+-])(\d{2}):(\d{2}))$/;

const DAYS_IN_MONTH = Object.freeze([
  31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31,
]);

function daysInMonth(year, month) {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return DAYS_IN_MONTH[month - 1];
}

export function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseIsoTimestamp(value) {
  if (typeof value !== 'string') return null;
  const match = ISO_TIMESTAMP_RE.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const offsetHour = match[9] === undefined ? 0 : Number(match[9]);
  const offsetMinute = match[10] === undefined ? 0 : Number(match[10]);
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  if (offsetHour > 23 || offsetMinute > 59) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function isNonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0;
}

function analyzeSnapshot(raw, index, normalized) {
  const issues = [];
  const addIssue = (message) => {
    if (!issues.includes(message)) issues.push(message);
  };

  const obj = isPlainObject(raw) ? raw : {};
  if (!isPlainObject(raw)) {
    addIssue('스냅샷 항목이 객체가 아닙니다.');
  }

  // id
  let id = null;
  if (typeof obj.id === 'string' && obj.id.trim() !== '') {
    id = obj.id.trim();
  } else {
    addIssue('필수 필드 id가 없거나 비어 있습니다.');
    id = `스냅샷_${index + 1}`;
  }

  // createdAt
  let createdAt = null;
  let createdAtMs = null;
  if (typeof obj.createdAt === 'string') {
    const ms = parseIsoTimestamp(obj.createdAt);
    if (ms === null) {
      addIssue('createdAt이 올바른 ISO 8601 시각 형식이 아닙니다.');
    } else {
      createdAt = obj.createdAt;
      createdAtMs = ms;
    }
  } else {
    addIssue('필수 필드 createdAt이 없습니다.');
  }

  // projectRevision
  const hasValidRevision = isNonNegativeInteger(obj.projectRevision);
  if (!hasValidRevision) {
    addIssue('projectRevision은 0 이상의 정수여야 합니다.');
  }

  // schemaVersion
  const hasValidSchema = Number.isInteger(obj.schemaVersion) && obj.schemaVersion >= 1;
  if (!hasValidSchema) {
    addIssue('schemaVersion은 1 이상의 정수여야 합니다.');
  }

  // checksumMatches
  if (typeof obj.checksumMatches !== 'boolean') {
    addIssue('checksumMatches는 불리언이어야 합니다.');
  }

  // sizeBytes
  if (!Number.isInteger(obj.sizeBytes) || obj.sizeBytes <= 0) {
    addIssue('sizeBytes는 1 이상의 정수여야 합니다.');
  }

  // media counts
  const hasValidReferenced = isNonNegativeInteger(obj.referencedMediaCount);
  if (!hasValidReferenced) {
    addIssue('referencedMediaCount는 0 이상의 정수여야 합니다.');
  }
  const hasValidMissing = isNonNegativeInteger(obj.missingMediaCount);
  if (!hasValidMissing) {
    addIssue('missingMediaCount는 0 이상의 정수여야 합니다.');
  }
  if (
    hasValidReferenced &&
    hasValidMissing &&
    obj.missingMediaCount > obj.referencedMediaCount
  ) {
    addIssue('missingMediaCount는 referencedMediaCount보다 클 수 없습니다.');
  }

  // explicit corruption flag
  if (obj.corrupted !== undefined && obj.corrupted !== null) {
    if (typeof obj.corrupted !== 'boolean') {
      addIssue('corrupted는 불리언이어야 합니다.');
    } else if (obj.corrupted) {
      addIssue('손상 플래그(corrupted)가 설정되어 있습니다.');
    }
  }

  // per-snapshot manual save revision override
  let effectiveManualRevision = normalized.lastManualSaveRevision;
  if (obj.lastManualSaveRevision !== undefined && obj.lastManualSaveRevision !== null) {
    if (!isNonNegativeInteger(obj.lastManualSaveRevision)) {
      addIssue('lastManualSaveRevision은 0 이상의 정수 또는 null이어야 합니다.');
    } else {
      effectiveManualRevision = obj.lastManualSaveRevision;
    }
  }

  const exclusionCodes = [];
  const exclusionMessages = [];
  const addExclusion = (code, message) => {
    if (!exclusionCodes.includes(code)) exclusionCodes.push(code);
    if (!exclusionMessages.includes(message)) exclusionMessages.push(message);
  };

  if (issues.length > 0) {
    addExclusion(REASON.STRUCTURE_CORRUPT, issues.join(' '));
  }

  if (obj.checksumMatches === false) {
    addExclusion(REASON.CHECKSUM_MISMATCH, MESSAGES[REASON.CHECKSUM_MISMATCH]);
  }

  if (
    hasValidSchema &&
    !normalized.supportedSchemaVersions.includes(obj.schemaVersion)
  ) {
    addExclusion(
      REASON.SCHEMA_INCOMPATIBLE,
      `스키마 버전 ${obj.schemaVersion}은(는) 지원 버전 [${normalized.supportedSchemaVersions.join(', ')}]에 없습니다.`,
    );
  }

  if (hasValidMissing && hasValidReferenced && obj.missingMediaCount > 0) {
    addExclusion(
      REASON.MEDIA_MISSING,
      `참조 미디어 ${obj.referencedMediaCount}개 중 ${obj.missingMediaCount}개가 누락되었습니다.`,
    );
  }

  return {
    index,
    id,
    raw,
    createdAt,
    createdAtMs,
    projectRevision: hasValidRevision ? obj.projectRevision : null,
    schemaVersion: hasValidSchema ? obj.schemaVersion : null,
    checksumMatches: typeof obj.checksumMatches === 'boolean' ? obj.checksumMatches : null,
    sizeBytes: Number.isInteger(obj.sizeBytes) ? obj.sizeBytes : null,
    referencedMediaCount: hasValidReferenced ? obj.referencedMediaCount : null,
    missingMediaCount: hasValidMissing ? obj.missingMediaCount : null,
    effectiveManualRevision,
    exclusionCodes,
    exclusionMessages,
    warnings: [],
  };
}

function addWarning(snapshot, code, message) {
  if (snapshot.warnings.some((w) => w.code === code && w.message === message)) {
    return;
  }
  snapshot.warnings.push({ code, message });
}

/**
 * 스냅샷별 무결성·경고·이상 징후를 평가한다.
 * 입력 순서를 자동저장 생성 순서로 간주해 리비전/시각 역행을 검사한다.
 */
export function evaluateSnapshots(normalized) {
  const evaluated = normalized.snapshots.map((raw, index) =>
    analyzeSnapshot(raw, index, normalized),
  );

  // duplicate IDs (warning, not exclusion)
  const seenIds = new Map();
  for (const snapshot of evaluated) {
    if (seenIds.has(snapshot.id)) {
      addWarning(
        snapshot,
        REASON.DUPLICATE_ID,
        `스냅샷 ID '${snapshot.id}'가 중복됩니다.`,
      );
    } else {
      seenIds.set(snapshot.id, snapshot.index);
    }
  }

  // manual-save comparison
  for (const snapshot of evaluated) {
    if (
      snapshot.projectRevision !== null &&
      snapshot.effectiveManualRevision !== null &&
      snapshot.projectRevision < snapshot.effectiveManualRevision
    ) {
      addWarning(
        snapshot,
        REASON.OLDER_THAN_MANUAL,
        `프로젝트 리비전 ${snapshot.projectRevision}이(가) 마지막 수동 저장 리비전 ${snapshot.effectiveManualRevision}보다 낮습니다.`,
      );
    }
  }

  // input-order anomalies
  let previous = null;
  for (const snapshot of evaluated) {
    const comparable =
      snapshot.createdAtMs !== null && snapshot.projectRevision !== null;
    if (!comparable) continue;

    if (previous !== null) {
      if (snapshot.projectRevision < previous.projectRevision) {
        addWarning(
          snapshot,
          REASON.REVISION_REGRESSION,
          `이전 스냅샷 '${previous.id}'(리비전 ${previous.projectRevision})보다 리비전이 낮습니다(${snapshot.projectRevision}).`,
        );
      }
      if (snapshot.createdAtMs < previous.createdAtMs) {
        addWarning(
          snapshot,
          REASON.TIME_REGRESSION,
          `이전 스냅샷 '${previous.id}'(${previous.createdAt})보다 생성 시각이 이전입니다(${snapshot.createdAt}).`,
        );
      }
    }
    previous = snapshot;
  }

  return evaluated.map((snapshot) => ({
    ...snapshot,
    healthy: snapshot.exclusionCodes.length === 0,
  }));
}
