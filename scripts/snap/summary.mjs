import { POLICY_DESCRIPTIONS, POLICIES } from './constants.mjs';
import { moveClip } from './move.mjs';

function compactSnap(snap) {
  if (!snap) return null;
  return {
    snapped: snap.snapped,
    reason: snap.reason,
    reasonLabel: snap.reasonLabel,
    distanceMs: snap.distanceMs,
    candidateMs: snap.candidateMs,
    startMs: snap.startMs,
  };
}

export function evaluateSample(sample) {
  const comparison = POLICIES.map((policy) => {
    const input = {
      ...sample.input,
      request: { ...sample.input.request, policy },
    };
    const result = moveClip(input);
    return {
      policy,
      ok: result.ok,
      reason: result.reason,
      message: result.message,
      snap: compactSnap(result.snap),
      targetStartMs: result.targetStartMs,
      finalStartMs: result.finalStartMs,
      changes: result.changes,
      overlappingClipIds: result.overlappingClipIds,
      lockedClipId: result.lockedClipId,
    };
  });

  return {
    id: sample.id,
    title: sample.title,
    description: sample.description,
    request: {
      clipId: sample.input.request.clipId,
      proposedStartMs: sample.input.request.proposedStartMs,
      snapThresholdMs: sample.input.request.snapThresholdMs,
      playheadMs: sample.input.request.playheadMs ?? null,
      markers: sample.input.request.markers ?? [],
    },
    comparison,
  };
}

export function buildSummary(samples) {
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new Error('요약을 만들 샘플이 필요합니다.');
  }
  return {
    schemaVersion: 1,
    title: '몬타컷 타임라인 스냅·겹침 해결 정책 비교 요약',
    dataKind: 'synthetic',
    policies: POLICIES.map((policy) => ({
      policy,
      label: POLICY_DESCRIPTIONS[policy].label,
      behavior: POLICY_DESCRIPTIONS[policy].behavior,
      rejectCondition: POLICY_DESCRIPTIONS[policy].rejectCondition,
    })),
    samples: samples.map(evaluateSample),
  };
}

function escapeCell(value) {
  return String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
}

function formatSnap(snap) {
  if (!snap) return '-';
  if (!snap.snapped) return '없음';
  return `${snap.reasonLabel} (${snap.distanceMs}ms)`;
}

function formatChanges(changes) {
  if (!changes || changes.length === 0) return '-';
  return changes
    .map((change) => {
      if (change.type === 'move') {
        return `${change.clipId}: move ${change.fromStartMs}→${change.toStartMs}`;
      }
      if (change.type === 'trim-end') {
        return `${change.clipId}: trim-end ${change.fromDurationMs}→${change.toDurationMs}`;
      }
      return `${change.clipId}: trim-start ${change.fromStartMs}→${change.toStartMs}, 길이 ${change.fromDurationMs}→${change.toDurationMs}`;
    })
    .join('<br>');
}

function formatObstacle(result) {
  const parts = [];
  if (result.lockedClipId) parts.push(`잠김: ${result.lockedClipId}`);
  if (result.overlappingClipIds && result.overlappingClipIds.length > 0) {
    parts.push(`겹침: ${result.overlappingClipIds.join(', ')}`);
  }
  return parts.length > 0 ? parts.join(' / ') : '-';
}

export function renderMarkdown(summary) {
  const lines = [];
  lines.push(`# ${summary.title}`);
  lines.push('');
  lines.push(`합성 데이터(${summary.dataKind}) 기준 정책별 비교표입니다. 결과는 제안용이며 실제 편집기 코드에는 반영되지 않습니다.`);
  lines.push('');
  lines.push('## 정책 정의');
  lines.push('');
  lines.push('| 정책 | 동작 | 거부 조건 |');
  lines.push('| --- | --- | --- |');
  for (const policy of summary.policies) {
    lines.push(
      `| ${escapeCell(policy.label)} | ${escapeCell(policy.behavior)} | ${escapeCell(policy.rejectCondition)} |`,
    );
  }
  lines.push('');

  summary.samples.forEach((sample, index) => {
    lines.push(`## 샘플 ${index + 1}: ${sample.title} (${sample.id})`);
    lines.push('');
    lines.push(sample.description);
    lines.push('');
    lines.push(
      `- 이동 클립: \`${sample.request.clipId}\` / 제안 시작: ${sample.request.proposedStartMs}ms / 스냅 임계값: ${sample.request.snapThresholdMs}ms`,
    );
    lines.push(
      `- 플레이헤드: ${sample.request.playheadMs ?? '없음'} / 마커: ${
        sample.request.markers.length > 0 ? sample.request.markers.join(', ') : '없음'
      }`,
    );
    lines.push('');
    lines.push(
      '| 정책 | 결과 | 사유 | 스냅 | 대상 시작(ms) | 최종 시작(ms) | 변경 내역 | 겹침/잠김 |',
    );
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const row of sample.comparison) {
      lines.push(
        `| ${escapeCell(row.policy)} | ${row.ok ? '성공' : '거부'} | ${escapeCell(row.reason ?? '-')} | ${escapeCell(formatSnap(row.snap))} | ${row.targetStartMs} | ${row.finalStartMs} | ${escapeCell(formatChanges(row.changes))} | ${escapeCell(formatObstacle(row))} |`,
      );
    }
    lines.push('');
  });

  return `${lines.join('\n').trimEnd()}\n`;
}
