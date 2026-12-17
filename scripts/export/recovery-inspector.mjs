/**
 * 복구 계획 판정기: 규칙 평가 결과를 재사용/재렌더 목록, 지표,
 * 백오프, JSON 결과와 마크다운 리포트로 조합한다.
 */

import {
  ExportRecoveryValidationError,
  validateInput,
} from './recovery-schema.mjs';
import {
  REUSE_BLOCK_CODES,
  RULE_CODES,
  STRUCTURE_BLOCK_CODES,
  computeBackoffSeconds,
  evaluateRules,
} from './recovery-rules.mjs';

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

function uniqueInOrder(values) {
  return [...new Set(values)];
}

const RECOMMENDATION_LABELS = Object.freeze({
  'resume-partial': '부분 재개 (재사용 가능 구간 유지, 나머지 재렌더)',
  'full-rerender': '전체 재렌더',
  'manual-intervention': '수동 개입 필요 (재시도 한도 초과)',
});

/**
 * 검증·정규화된 job/policy로 복구 계획을 판정한다.
 * @param {object} job
 * @param {object} policy
 */
export function buildRecoveryPlan(job, policy) {
  const findings = evaluateRules(job, policy);

  const structureFindings = findings.filter((finding) =>
    STRUCTURE_BLOCK_CODES.includes(finding.code),
  );
  const structuralInvalid = structureFindings.length > 0;

  const reuseBlockFindings = findings.filter((finding) =>
    REUSE_BLOCK_CODES.includes(finding.code),
  );
  const blockedReuseIds = new Set(reuseBlockFindings.flatMap((finding) => finding.chunkIds));

  const codesByChunk = new Map();
  for (const finding of findings) {
    if (finding.severity !== 'block') continue;
    for (const chunkId of finding.chunkIds) {
      if (!codesByChunk.has(chunkId)) codesByChunk.set(chunkId, []);
      codesByChunk.get(chunkId).push(finding.code);
    }
  }

  const toChunkSummary = (chunk) => ({
    chunkId: chunk.chunkId,
    startFrame: chunk.startFrame,
    endFrame: chunk.endFrame,
    frames: chunk.endFrame - chunk.startFrame,
  });

  const reusableIds = new Set();
  if (!structuralInvalid) {
    for (const chunk of job.chunks) {
      if (chunk.status === 'completed' && !blockedReuseIds.has(chunk.chunkId)) {
        reusableIds.add(chunk.chunkId);
      }
    }
  }

  const reusableChunks = job.chunks
    .filter((chunk) => reusableIds.has(chunk.chunkId))
    .map(toChunkSummary);

  const rerenderChunks = job.chunks
    .filter((chunk) => !reusableIds.has(chunk.chunkId))
    .map((chunk) => {
      const reasons = [...(codesByChunk.get(chunk.chunkId) ?? [])];
      if (chunk.status !== 'completed') reasons.push('NOT_COMPLETED');
      if (structuralInvalid) reasons.push('STRUCTURAL_INVALID');
      return {
        ...toChunkSummary(chunk),
        status: chunk.status,
        reasons: uniqueInOrder(reasons),
      };
    });

  const completedChunks = job.chunks.filter((chunk) => chunk.status === 'completed');
  const failedChunks = job.chunks.filter((chunk) => chunk.status === 'failed');

  const reusableFrames = structuralInvalid
    ? 0
    : reusableChunks.reduce((sum, chunk) => sum + chunk.frames, 0);
  const expectedRerenderFrames = structuralInvalid
    ? job.totalFrames
    : rerenderChunks.reduce((sum, chunk) => sum + chunk.frames, 0);
  const savedFrames = Math.max(0, job.totalFrames - expectedRerenderFrames);
  const savingsRate = job.totalFrames > 0 ? round4(savedFrames / job.totalFrames) : 0;

  const completionRatio =
    job.chunks.length === 0 ? 0 : round4(completedChunks.length / job.chunks.length);
  const completionFrameRatio =
    job.totalFrames > 0
      ? round4(completedChunks.reduce((sum, chunk) => sum + (chunk.endFrame - chunk.startFrame), 0) / job.totalFrames)
      : 0;

  const retryBlocked = findings.some(
    (finding) => finding.code === RULE_CODES.RETRY_LIMIT_EXCEEDED && finding.severity === 'block',
  );
  const retryAllowed = !retryBlocked;
  const retriesUsedMax = failedChunks.reduce(
    (max, chunk) => Math.max(max, Math.max(0, chunk.attempts - 1)),
    0,
  );

  let nextBackoffSeconds;
  if (retryBlocked) {
    nextBackoffSeconds = null;
  } else if (rerenderChunks.length === 0) {
    nextBackoffSeconds = 0;
  } else {
    nextBackoffSeconds = computeBackoffSeconds(
      policy.backoffBaseSeconds,
      policy.backoffMaxSeconds,
      retriesUsedMax,
    );
  }

  let recommendation;
  if (retryBlocked) {
    recommendation = 'manual-intervention';
  } else if (structuralInvalid || reusableChunks.length === 0) {
    recommendation = 'full-rerender';
  } else {
    recommendation = 'resume-partial';
  }

  const blocked = findings.some((finding) => finding.severity === 'block');

  return {
    schemaVersion: '1.0',
    jobId: job.jobId,
    hashes: {
      timelineHash: job.timelineHash,
      presetHash: job.presetHash,
    },
    elapsedMs: job.elapsedMs,
    planValid: !structuralInvalid,
    verdict: {
      recommendation,
      recommendationLabel: RECOMMENDATION_LABELS[recommendation],
      blocked,
      retryAllowed,
      retryBlocked,
      structuralInvalid,
    },
    reusableChunks,
    rerenderChunks,
    metrics: {
      totalFrames: job.totalFrames,
      totalChunks: job.chunks.length,
      completedChunks: completedChunks.length,
      failedChunks: failedChunks.length,
      completionRatio,
      completionFrameRatio,
      reusableFrames,
      expectedRerenderFrames,
      savedFrames,
      savingsRate,
      retriesUsedMax,
    },
    nextBackoffSeconds,
    findings,
  };
}

/**
 * 입력({job, policy})을 검증하고 복구 계획 결과(JSON 객체)를 반환한다.
 * 스키마 오류 시 ExportRecoveryValidationError를 던진다.
 * @param {{job: unknown, policy?: unknown}} input
 */
export function inspectExport(input) {
  const validation = validateInput(input);
  if (!validation.valid) {
    throw new ExportRecoveryValidationError(validation.errors);
  }
  const { job, policy } = validation.normalized;
  return buildRecoveryPlan(job, policy);
}

function formatPercent(ratio) {
  return `${(ratio * 100).toFixed(1)}%`;
}

function tableOrNone(headers, rows, noneText = '없음') {
  if (rows.length === 0) return noneText;
  const lines = [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
  ];
  return lines.join('\n');
}

const SEVERITY_LABELS = Object.freeze({
  block: '차단',
  warn: '경고',
});

/**
 * 판정 결과를 한국어 마크다운 리포트로 렌더링한다.
 * @param {ReturnType<typeof buildRecoveryPlan>} result
 */
export function renderMarkdownReport(result) {
  const { metrics, verdict } = result;
  const lines = [];
  lines.push(`# 몬타컷 내보내기 복구 계획 리포트: ${result.jobId}`);
  lines.push('');
  lines.push(`- 타임라인 해시: \`${result.hashes.timelineHash}\``);
  lines.push(`- 프리셋 해시: \`${result.hashes.presetHash}\``);
  lines.push(`- 경과 시간: ${result.elapsedMs}ms`);
  lines.push('');
  lines.push('## 판정');
  lines.push('');
  lines.push(`- 권고: **${verdict.recommendationLabel}** (\`${verdict.recommendation}\`)`);
  lines.push(`- 계획 유효: ${result.planValid ? '예' : '아니오 (구간 구조 오류)'}`);
  lines.push(`- 재시도 허용: ${verdict.retryAllowed ? '예' : '아니오 (수동 개입 권고)'}`);
  lines.push(
    `- 다음 재시도 백오프: ${
      result.nextBackoffSeconds === null ? '없음 (재시도 차단)' : `${result.nextBackoffSeconds}초`
    }`,
  );
  lines.push(
    `- 예상 재렌더: ${metrics.expectedRerenderFrames}프레임 / 전체 ${metrics.totalFrames}프레임 (절감률 ${formatPercent(metrics.savingsRate)})`,
  );
  lines.push('');
  lines.push('## 재사용 구간');
  lines.push('');
  lines.push(
    tableOrNone(
      ['구간 ID', '시작', '끝', '프레임'],
      result.reusableChunks.map((chunk) => [
        chunk.chunkId,
        chunk.startFrame,
        chunk.endFrame,
        chunk.frames,
      ]),
    ),
  );
  lines.push('');
  lines.push('## 재렌더 구간');
  lines.push('');
  lines.push(
    tableOrNone(
      ['구간 ID', '시작', '끝', '프레임', '상태', '사유'],
      result.rerenderChunks.map((chunk) => [
        chunk.chunkId,
        chunk.startFrame,
        chunk.endFrame,
        chunk.frames,
        chunk.status,
        chunk.reasons.length > 0 ? chunk.reasons.join(', ') : '-',
      ]),
    ),
  );
  lines.push('');
  lines.push('## 지표');
  lines.push('');
  lines.push(
    `- 완료 구간: ${metrics.completedChunks}/${metrics.totalChunks} (${formatPercent(metrics.completionRatio)})`,
  );
  lines.push(`- 완료 프레임 비율: ${formatPercent(metrics.completionFrameRatio)}`);
  lines.push(`- 재사용 프레임: ${metrics.reusableFrames}`);
  lines.push(`- 예상 재렌더 프레임: ${metrics.expectedRerenderFrames}`);
  lines.push(`- 절감 프레임: ${metrics.savedFrames} (절감률 ${formatPercent(metrics.savingsRate)})`);
  lines.push(`- 최대 사용 재시도: ${metrics.retriesUsedMax}`);
  lines.push('');
  lines.push('## 규칙 발견사항');
  lines.push('');
  lines.push(
    tableOrNone(
      ['등급', '규칙', '구간 ID', '메시지'],
      result.findings.map((finding) => [
        SEVERITY_LABELS[finding.severity] ?? finding.severity,
        finding.code,
        finding.chunkIds.length > 0 ? finding.chunkIds.join(', ') : '-',
        finding.message,
      ]),
      '발견된 규칙 위반이 없습니다.',
    ),
  );
  lines.push('');
  lines.push('> 이 리포트는 제안이며 실제 렌더 전 사람의 검수가 필요합니다.');
  lines.push('');
  return lines.join('\n');
}
