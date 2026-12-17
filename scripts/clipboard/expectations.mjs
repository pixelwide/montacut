// 샘플 expected 객체와 평가 결과를 비교한다.

export function verifyExpectation(result, expected) {
  const mismatches = [];
  if (!expected || typeof expected !== 'object') {
    return ['expected 객체가 없습니다.'];
  }

  const compare = (label, actual, wanted) => {
    if (wanted === undefined) return;
    if (actual !== wanted) {
      mismatches.push(
        `${label}: 기대 ${JSON.stringify(wanted)}, 실제 ${JSON.stringify(actual)}`,
      );
    }
  };

  compare('status', result.status, expected.status);
  compare('reasonCode', result.reasonCode, expected.reasonCode);
  compare('applied', result.applied, expected.applied);
  compare('summary.pastedCount', result.summary.pastedCount, expected.pastedCount);
  compare(
    'summary.pastedAppliedCount',
    result.summary.pastedAppliedCount,
    expected.pastedAppliedCount,
  );
  compare('summary.splitCount', result.summary.splitCount, expected.splitCount);
  compare('summary.trimmedCount', result.summary.trimmedCount, expected.trimmedCount);
  compare('summary.removedCount', result.summary.removedCount, expected.removedCount);
  compare('summary.shiftedCount', result.summary.shiftedCount, expected.shiftedCount);
  compare(
    'summary.clipCountAfter',
    result.summary.clipCountAfter,
    expected.afterClipCount,
  );

  if (expected.errorCodes) {
    for (const code of expected.errorCodes) {
      if (!result.errors.some((issue) => issue.code === code)) {
        mismatches.push(`errorCodes: ${code} 가 오류 목록에 없습니다.`);
      }
    }
  }
  if (expected.warningCodes) {
    for (const code of expected.warningCodes) {
      if (!result.warnings.some((issue) => issue.code === code)) {
        mismatches.push(`warningCodes: ${code} 가 경고 목록에 없습니다.`);
      }
    }
  }
  if (expected.afterClipIds) {
    const actualIds = result.after.clips.map((clip) => clip.id).sort();
    const wantedIds = [...expected.afterClipIds].sort();
    if (JSON.stringify(actualIds) !== JSON.stringify(wantedIds)) {
      mismatches.push(
        `afterClipIds: 기대 ${JSON.stringify(wantedIds)}, 실제 ${JSON.stringify(actualIds)}`,
      );
    }
  }

  return mismatches;
}
