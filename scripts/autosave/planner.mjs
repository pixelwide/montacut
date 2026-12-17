import { MESSAGES, REASON, STATUS } from './constants.mjs';
import { evaluateSnapshots } from './integrity.mjs';
import { applyRetention, compareRecency } from './retention.mjs';
import { normalizeInput } from './validate.mjs';

function unique(values) {
  return [...new Set(values)];
}

function buildClassification(snapshot) {
  const warningCodes = snapshot.warnings.map((w) => w.code);
  const warningMessages = snapshot.warnings.map((w) => w.message);
  let status = STATUS.PASS;
  if (!snapshot.healthy) status = STATUS.ERROR;
  else if (snapshot.warnings.length > 0) status = STATUS.WARNING;

  return {
    index: snapshot.index,
    id: snapshot.id,
    status,
    codes: unique([...snapshot.exclusionCodes, ...warningCodes]),
    messages: unique([...snapshot.exclusionMessages, ...warningMessages]),
  };
}

/**
 * 복구 계획 JSON을 생성한다.
 * @param {unknown} rawInput 스냅샷 배열 또는 설정 객체
 */
export function buildRecoveryPlan(rawInput) {
  const normalized = normalizeInput(rawInput);
  const evaluated = evaluateSnapshots(normalized);
  const retention = applyRetention(evaluated, normalized.policy);

  const healthySorted = evaluated
    .filter((snapshot) => snapshot.healthy)
    .sort(compareRecency);

  const candidates = healthySorted.map((snapshot, i) => {
    const isTop = i === 0;
    const reasonCode = isTop ? REASON.LATEST_HEALTHY : REASON.FALLBACK_HEALTHY;
    return {
      rank: i + 1,
      index: snapshot.index,
      id: snapshot.id,
      createdAt: snapshot.createdAt,
      projectRevision: snapshot.projectRevision,
      schemaVersion: snapshot.schemaVersion,
      sizeBytes: snapshot.sizeBytes,
      referencedMediaCount: snapshot.referencedMediaCount,
      missingMediaCount: snapshot.missingMediaCount,
      reasonCodes: [reasonCode],
      reasonMessages: [
        isTop
          ? MESSAGES[REASON.LATEST_HEALTHY]
          : MESSAGES[REASON.FALLBACK_HEALTHY],
      ],
      warningCodes: unique(snapshot.warnings.map((w) => w.code)),
      warningMessages: unique(snapshot.warnings.map((w) => w.message)),
    };
  });

  const recommended = candidates.length > 0 ? candidates[0] : null;

  const excluded = evaluated
    .filter((snapshot) => !snapshot.healthy)
    .map((snapshot) => ({
      index: snapshot.index,
      id: snapshot.id,
      codes: [...snapshot.exclusionCodes],
      messages: [...snapshot.exclusionMessages],
    }));

  const warnings = evaluated.flatMap((snapshot) =>
    snapshot.warnings.map((warning) => ({
      index: snapshot.index,
      id: snapshot.id,
      code: warning.code,
      message: warning.message,
    })),
  );

  const anomalies = {
    revisionRegressions: warnings
      .filter((w) => w.code === REASON.REVISION_REGRESSION)
      .map((w) => ({ index: w.index, id: w.id, message: w.message })),
    timeRegressions: warnings
      .filter((w) => w.code === REASON.TIME_REGRESSION)
      .map((w) => ({ index: w.index, id: w.id, message: w.message })),
  };

  const classifications = evaluated.map(buildClassification);

  const notices = [];
  if (normalized.snapshots.length === 0) {
    notices.push({
      code: REASON.EMPTY_LIST,
      message: MESSAGES[REASON.EMPTY_LIST],
    });
  }

  let status;
  if (candidates.length === 0) status = STATUS.ERROR;
  else if (
    excluded.length > 0 ||
    warnings.length > 0 ||
    notices.length > 0
  ) {
    status = STATUS.WARNING;
  } else {
    status = STATUS.PASS;
  }

  const manualRevision = normalized.lastManualSaveRevision;
  const manualSave = {
    lastManualSaveRevision: manualRevision,
    manualSaveIsNewerThanRecommended:
      manualRevision !== null &&
      recommended !== null &&
      recommended.projectRevision < manualRevision,
    olderCandidateCount:
      manualRevision === null
        ? 0
        : candidates.filter((c) => c.projectRevision < manualRevision).length,
  };

  return {
    projectId: normalized.projectId,
    status,
    summary: {
      total: evaluated.length,
      healthyCount: candidates.length,
      excludedCount: excluded.length,
      candidateCount: candidates.length,
      warningCount: warnings.length,
      recommendedId: recommended ? recommended.id : null,
      recommendedRevision: recommended ? recommended.projectRevision : null,
      recommendedCreatedAt: recommended ? recommended.createdAt : null,
      status,
      manualSave,
    },
    recommended,
    candidates,
    excluded,
    warnings,
    anomalies,
    retention,
    classifications,
    notices,
  };
}
