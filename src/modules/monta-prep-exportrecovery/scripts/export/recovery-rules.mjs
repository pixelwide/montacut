/**
 * 복구 계획 검사 규칙.
 * 각 규칙은 차단(block) 또는 경고(warn) 등급의 발견사항(findings)을 만든다.
 * 모든 발견사항은 규칙 코드, 등급, 관련 구간 ID, 한국어 메시지를 포함한다.
 */

export const RULE_CODES = Object.freeze({
  HASH_TIMELINE_MISMATCH: 'HASH_TIMELINE_MISMATCH',
  HASH_PRESET_MISMATCH: 'HASH_PRESET_MISMATCH',
  CHECKSUM_MISSING: 'CHECKSUM_MISSING',
  CHECKSUM_MISMATCH: 'CHECKSUM_MISMATCH',
  CHUNK_OVERLAP: 'CHUNK_OVERLAP',
  CHUNK_GAP: 'CHUNK_GAP',
  CHUNK_OUT_OF_RANGE: 'CHUNK_OUT_OF_RANGE',
  RETRY_LIMIT_EXCEEDED: 'RETRY_LIMIT_EXCEEDED',
  REPEATED_FAILURE: 'REPEATED_FAILURE',
  LOW_COMPLETION: 'LOW_COMPLETION',
});

/** 완료 구간 재사용을 막는 규칙 코드 */
export const REUSE_BLOCK_CODES = Object.freeze([
  RULE_CODES.HASH_TIMELINE_MISMATCH,
  RULE_CODES.HASH_PRESET_MISMATCH,
  RULE_CODES.CHECKSUM_MISSING,
  RULE_CODES.CHECKSUM_MISMATCH,
]);

/** 구간 구조 자체를 무효화하는 규칙 코드 */
export const STRUCTURE_BLOCK_CODES = Object.freeze([
  RULE_CODES.CHUNK_OVERLAP,
  RULE_CODES.CHUNK_GAP,
  RULE_CODES.CHUNK_OUT_OF_RANGE,
]);

function makeFinding(code, severity, chunkIds, message, extra = {}) {
  return { code, severity, chunkIds, message, ...extra };
}

/**
 * 지수 백오프(초)를 계산한다. base * 2^exponent, max로 상한.
 */
export function computeBackoffSeconds(baseSeconds, maxSeconds, exponent) {
  const safeExponent = Math.max(0, exponent);
  const raw = baseSeconds * 2 ** safeExponent;
  return Math.min(maxSeconds, raw);
}

function formatPercent(ratio) {
  return `${(ratio * 100).toFixed(1)}%`;
}

/**
 * 정규화된 job/policy에 대해 모든 규칙을 평가한다.
 * @param {object} job normalizeJob 결과
 * @param {object} policy normalizePolicy 결과
 * @returns {Array<object>} findings
 */
export function evaluateRules(job, policy) {
  const findings = [];

  // 1) 해시·체크섬 재사용 조건 (완료 구간만 대상)
  for (const chunk of job.chunks) {
    if (chunk.status !== 'completed') continue;

    if (policy.reuse.requireTimelineHashMatch) {
      if (chunk.timelineHash === null) {
        findings.push(
          makeFinding(
            RULE_CODES.HASH_TIMELINE_MISMATCH,
            'block',
            [chunk.chunkId],
            `구간 ${chunk.chunkId}: 타임라인 해시가 없어 완료 구간을 재사용할 수 없습니다.`,
          ),
        );
      } else if (chunk.timelineHash !== job.timelineHash) {
        findings.push(
          makeFinding(
            RULE_CODES.HASH_TIMELINE_MISMATCH,
            'block',
            [chunk.chunkId],
            `구간 ${chunk.chunkId}: 타임라인 해시가 현재 작업과 달라 완료 구간을 재사용할 수 없습니다. (구간: ${chunk.timelineHash}, 현재: ${job.timelineHash})`,
          ),
        );
      }
    }

    if (policy.reuse.requirePresetHashMatch) {
      if (chunk.presetHash === null) {
        findings.push(
          makeFinding(
            RULE_CODES.HASH_PRESET_MISMATCH,
            'block',
            [chunk.chunkId],
            `구간 ${chunk.chunkId}: 프리셋 해시가 없어 완료 구간을 재사용할 수 없습니다.`,
          ),
        );
      } else if (chunk.presetHash !== job.presetHash) {
        findings.push(
          makeFinding(
            RULE_CODES.HASH_PRESET_MISMATCH,
            'block',
            [chunk.chunkId],
            `구간 ${chunk.chunkId}: 프리셋 해시가 현재 작업과 달라 완료 구간을 재사용할 수 없습니다. (구간: ${chunk.presetHash}, 현재: ${job.presetHash})`,
          ),
        );
      }
    }

    if (policy.reuse.requireChecksum) {
      if (chunk.checksum === null) {
        findings.push(
          makeFinding(
            RULE_CODES.CHECKSUM_MISSING,
            'block',
            [chunk.chunkId],
            `구간 ${chunk.chunkId}: 체크섬이 누락되어 완료 구간을 재사용할 수 없습니다.`,
          ),
        );
      } else {
        const expected = job.checksumManifest[chunk.chunkId];
        if (expected !== undefined && expected !== chunk.checksum) {
          findings.push(
            makeFinding(
              RULE_CODES.CHECKSUM_MISMATCH,
              'block',
              [chunk.chunkId],
              `구간 ${chunk.chunkId}: 체크섬이 기대값과 일치하지 않아 완료 구간을 재사용할 수 없습니다. (구간: ${chunk.checksum}, 기대: ${expected})`,
            ),
          );
        }
      }
    }
  }

  // 2) 구간 구조: 겹침·빈틈·범위 초과
  const sorted = [...job.chunks].sort((a, b) => {
    if (a.startFrame !== b.startFrame) return a.startFrame - b.startFrame;
    if (a.endFrame !== b.endFrame) return a.endFrame - b.endFrame;
    return a.chunkId.localeCompare(b.chunkId);
  });

  if (sorted.length > 0) {
    const first = sorted[0];
    if (first.startFrame > 0) {
      findings.push(
        makeFinding(
          RULE_CODES.CHUNK_GAP,
          'block',
          [first.chunkId],
          `구간 ${first.chunkId}: 0~${first.startFrame} 프레임 구간에 ${first.startFrame}프레임 빈틈이 있습니다.`,
        ),
      );
    }

    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      if (cur.startFrame < prev.endFrame) {
        const overlap = Math.min(prev.endFrame, cur.endFrame) - cur.startFrame;
        findings.push(
          makeFinding(
            RULE_CODES.CHUNK_OVERLAP,
            'block',
            [prev.chunkId, cur.chunkId],
            `구간 ${prev.chunkId}와 ${cur.chunkId}: ${overlap}프레임 겹칩니다. (${prev.chunkId}: ${prev.startFrame}~${prev.endFrame}, ${cur.chunkId}: ${cur.startFrame}~${cur.endFrame})`,
          ),
        );
      } else if (cur.startFrame > prev.endFrame) {
        findings.push(
          makeFinding(
            RULE_CODES.CHUNK_GAP,
            'block',
            [prev.chunkId, cur.chunkId],
            `구간 ${prev.chunkId}와 ${cur.chunkId} 사이에 ${cur.startFrame - prev.endFrame}프레임 빈틈이 있습니다. (${prev.chunkId} 끝: ${prev.endFrame}, ${cur.chunkId} 시작: ${cur.startFrame})`,
          ),
        );
      }
    }

    for (const chunk of sorted) {
      if (chunk.endFrame > job.totalFrames) {
        findings.push(
          makeFinding(
            RULE_CODES.CHUNK_OUT_OF_RANGE,
            'block',
            [chunk.chunkId],
            `구간 ${chunk.chunkId}: 끝 프레임 ${chunk.endFrame}이 전체 프레임 수 ${job.totalFrames}을 초과합니다.`,
          ),
        );
      }
    }

    const last = sorted[sorted.length - 1];
    if (last.endFrame < job.totalFrames) {
      findings.push(
        makeFinding(
          RULE_CODES.CHUNK_GAP,
          'block',
          [last.chunkId],
          `구간 ${last.chunkId}: ${last.endFrame}~${job.totalFrames} 프레임 구간에 ${job.totalFrames - last.endFrame}프레임 빈틈이 있습니다.`,
        ),
      );
    }
  }

  // 3) 최대 재시도 초과
  const failedChunks = job.chunks.filter((chunk) => chunk.status === 'failed');
  for (const chunk of failedChunks) {
    const retriesUsed = Math.max(0, chunk.attempts - 1);
    if (retriesUsed >= policy.maxRetries) {
      findings.push(
        makeFinding(
          RULE_CODES.RETRY_LIMIT_EXCEEDED,
          'block',
          [chunk.chunkId],
          `구간 ${chunk.chunkId}: 재시도 ${retriesUsed}회로 최대 재시도 ${policy.maxRetries}회에 도달해 재시도를 차단합니다. 수동 개입을 권고합니다.`,
          { retriesUsed, maxRetries: policy.maxRetries },
        ),
      );
    }
  }

  // 4) 같은 실패 사유 반복 -> 경고 + 백오프 제안
  const failureGroups = new Map();
  for (const chunk of failedChunks) {
    if (chunk.failureCode === null) continue;
    if (!failureGroups.has(chunk.failureCode)) {
      failureGroups.set(chunk.failureCode, []);
    }
    failureGroups.get(chunk.failureCode).push(chunk);
  }
  for (const [failureCode, chunks] of failureGroups) {
    if (chunks.length >= policy.repeatFailureThreshold) {
      const suggestedBackoffSeconds = computeBackoffSeconds(
        policy.backoffBaseSeconds,
        policy.backoffMaxSeconds,
        chunks.length - 1,
      );
      findings.push(
        makeFinding(
          RULE_CODES.REPEATED_FAILURE,
          'warn',
          chunks.map((chunk) => chunk.chunkId),
          `실패 사유 '${failureCode}'가 ${chunks.length}개 구간에서 반복되었습니다. 백오프 ${suggestedBackoffSeconds}초 적용을 제안합니다.`,
          { failureCode, occurrences: chunks.length, suggestedBackoffSeconds },
        ),
      );
    }
  }

  // 5) 완료 구간 비율이 낮으면 전체 재렌더 권고 경고
  const completedChunks = job.chunks.filter((chunk) => chunk.status === 'completed');
  const completionRatio = job.chunks.length === 0 ? 0 : completedChunks.length / job.chunks.length;
  if (completionRatio < policy.lowCompletionThreshold) {
    const incompleteIds = job.chunks
      .filter((chunk) => chunk.status !== 'completed')
      .map((chunk) => chunk.chunkId);
    findings.push(
      makeFinding(
        RULE_CODES.LOW_COMPLETION,
        'warn',
        incompleteIds,
        `완료 구간 비율이 ${formatPercent(completionRatio)}로 기준 ${formatPercent(policy.lowCompletionThreshold)}보다 낮습니다. 전체 재렌더가 유리할 수 있습니다.`,
        { completionRatio, threshold: policy.lowCompletionThreshold },
      ),
    );
  }

  return findings;
}
