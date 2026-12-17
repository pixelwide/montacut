import { MESSAGES, REASON } from './constants.mjs';

export function compareRecency(a, b) {
  const aTime = a.createdAtMs ?? -Infinity;
  const bTime = b.createdAtMs ?? -Infinity;
  if (bTime !== aTime) return bTime - aTime;
  const aRev = a.projectRevision ?? -1;
  const bRev = b.projectRevision ?? -1;
  if (bRev !== aRev) return bRev - aRev;
  return a.index - b.index;
}

/**
 * 보관 정책(최근 N개 유지 + 최소 시간 간격 솎기)을 적용한다.
 * - 무결성 오류 스냅샷은 항상 삭제 후보(손상본_삭제)로 분류한다.
 * - 정상 스냅샷은 최신순으로 정렬해 최근 N개를 유지하고,
 *   이후에는 직전 유지 스냅샷과 minIntervalMinutes 이상 차이날 때만 유지한다.
 */
export function applyRetention(evaluated, policy) {
  const decisions = new Map();

  const healthySorted = evaluated
    .filter((snapshot) => snapshot.healthy)
    .sort(compareRecency);

  let keptRecent = 0;
  let anchorMs = null;

  for (const snapshot of healthySorted) {
    if (keptRecent < policy.keepRecent) {
      decisions.set(snapshot.index, {
        action: 'keep',
        reasonCodes: [REASON.KEEP_RECENT],
        reasonMessages: [
          `보관 정책의 최근 ${policy.keepRecent}개 범위에 포함됩니다.`,
        ],
      });
      keptRecent += 1;
      anchorMs = snapshot.createdAtMs;
      continue;
    }

    const gapMinutes = (anchorMs - snapshot.createdAtMs) / 60000;
    if (gapMinutes >= policy.minIntervalMinutes) {
      decisions.set(snapshot.index, {
        action: 'keep',
        reasonCodes: [REASON.KEEP_INTERVAL],
        reasonMessages: [
          `직전 유지 스냅샷과 ${Math.round(gapMinutes * 100) / 100}분 차이로 최소 간격 ${policy.minIntervalMinutes}분을 충족합니다.`,
        ],
      });
      anchorMs = snapshot.createdAtMs;
    } else {
      decisions.set(snapshot.index, {
        action: 'delete',
        reasonCodes: [REASON.DELETE_INTERVAL],
        reasonMessages: [
          `직전 유지 스냅샷과 ${Math.round(gapMinutes * 100) / 100}분 차이로 최소 간격 ${policy.minIntervalMinutes}분에 미달합니다.`,
        ],
      });
    }
  }

  for (const snapshot of evaluated) {
    if (snapshot.healthy) continue;
    decisions.set(snapshot.index, {
      action: 'delete',
      reasonCodes: [REASON.DELETE_INVALID, ...snapshot.exclusionCodes],
      reasonMessages: [
        MESSAGES[REASON.DELETE_INVALID],
        ...snapshot.exclusionMessages,
      ],
    });
  }

  const keep = [];
  const deleteCandidates = [];

  for (const snapshot of evaluated) {
    const decision = decisions.get(snapshot.index);
    const entry = {
      index: snapshot.index,
      id: snapshot.id,
      createdAt: snapshot.createdAt,
      projectRevision: snapshot.projectRevision,
      reasonCodes: decision.reasonCodes,
      reasonMessages: decision.reasonMessages,
    };
    if (decision.action === 'keep') keep.push(entry);
    else deleteCandidates.push(entry);
  }

  return {
    policy: { ...policy },
    keep,
    delete: deleteCandidates,
  };
}
