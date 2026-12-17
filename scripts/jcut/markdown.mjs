/**
 * 분석 결과를 한국어 마크다운 요약으로 렌더링한다.
 */

import { STATUS_LABELS } from './messages.mjs';

function cell(value) {
  if (value === null || value === undefined) return '-';
  return String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function statusLabel(status) {
  return STATUS_LABELS[status] ?? status;
}

function formatRange(startMs, endMs) {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return '-';
  return `${startMs}–${endMs}`;
}

function formatAfter(after) {
  if (!after) return '-';
  return formatRange(after.audioStartMs, after.audioEndMs);
}

function formatBefore(before) {
  if (!before) return '-';
  return formatRange(before.audioStartMs, before.audioEndMs);
}

function boolLabel(value) {
  return value ? '예' : '아니오';
}

/**
 * @param {object} result - analyzeTimeline 반환값 (markdown 제외)
 * @returns {string}
 */
export function renderMarkdown(result) {
  const { policy, summary, clips, adjacency, issues } = result;
  const lines = [];

  lines.push('# 몬타컷 J컷·L컷 오디오 오프셋 정합 검사 결과');
  lines.push('');
  lines.push(`- 전체 상태: **${statusLabel(result.status)}** (\`${result.status}\`)`);
  lines.push(`- 클립 수: ${summary.clipCount}`);
  lines.push(`- 오류: ${summary.errorCount} / 경고: ${summary.warningCount} / 통과 클립: ${summary.passCount}`);
  lines.push(`- J컷: ${summary.jCutCount} / L컷: ${summary.lCutCount} / 동기: ${summary.syncCount} / 복합 컷: ${summary.complexCutCount} / 불일치: ${summary.mismatchCount}`);
  lines.push(`- 오프셋 초과: ${summary.offsetExceededCount} / 겹침: ${summary.overlapCount} / 빈틈: ${summary.gapCount} / 잠금 차단: ${summary.lockedBlockedCount} / 제안 최소 길이 위반: ${summary.minLengthViolationCount}`);
  lines.push('');

  lines.push('## 정책');
  lines.push('');
  lines.push('| 항목 | 값 |');
  lines.push('| --- | --- |');
  lines.push(`| 최대 오프셋 (ms) | ${cell(policy.maxOffsetMs)} |`);
  lines.push(`| 최소 클립 길이 (ms) | ${cell(policy.minClipLengthMs)} |`);
  lines.push(`| 오디오 겹침 허용 | ${cell(boolLabel(policy.allowAudioOverlap))} |`);
  lines.push(`| 잠금 클립 이동 금지 | ${cell(boolLabel(policy.lockedClipsImmobile))} |`);
  lines.push('');

  lines.push('## 클립별 판정');
  lines.push('');
  if (clips.length === 0) {
    lines.push('클립이 없습니다.');
  } else {
    lines.push('| 클립 | 트랙 | 잠금 | 분류 | 비디오 구간 (ms) | 오디오 구간 (ms) | 선행 (ms) | 후행 (ms) | 상태 | 사유 코드 | 사유 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const clip of clips) {
      lines.push(
        `| ${cell(clip.id)} | ${cell(clip.track)} | ${cell(boolLabel(clip.locked))} | ${cell(clip.classificationLabel)} | ${cell(formatRange(clip.videoStartMs, clip.videoEndMs))} | ${cell(formatRange(clip.audioStartMs, clip.audioEndMs))} | ${cell(clip.leadMs)} | ${cell(clip.tailMs)} | ${cell(statusLabel(clip.status))} | ${cell(clip.resultCode)} | ${cell(clip.resultMessage)} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 인접 오디오 경계');
  lines.push('');
  if (adjacency.length === 0) {
    lines.push('검사할 인접 클립 쌍이 없습니다.');
  } else {
    lines.push('| 트랙 | 이전 클립 | 다음 클립 | 구분 | 겹침 (ms) | 빈틈 (ms) | 상태 | 조정 대상 | 최소 길이 위반 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const record of adjacency) {
      const kindLabel = record.kind === 'overlap'
        ? (record.allowedOverlap ? '겹침(허용)' : '겹침')
        : record.kind === 'gap' ? '빈틈' : '연속';
      lines.push(
        `| ${cell(record.track)} | ${cell(record.prevClipId)} | ${cell(record.nextClipId)} | ${cell(kindLabel)} | ${cell(record.overlapMs)} | ${cell(record.gapMs)} | ${cell(statusLabel(record.status))} | ${cell(record.suggestion.adjustedClipId)} | ${cell(boolLabel(record.suggestion.minLengthViolation))} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 정렬 제안');
  lines.push('');
  if (clips.length === 0) {
    lines.push('정렬 제안이 없습니다.');
  } else {
    lines.push('| 클립 | 필요 | 차단 | 적용 전 오디오 | 적용 후 오디오 | 결과 길이 (ms) | 최소 길이 위반 | 사유 코드 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const clip of clips) {
      const s = clip.suggestion;
      lines.push(
        `| ${cell(clip.id)} | ${cell(boolLabel(s.required))} | ${cell(boolLabel(s.blocked))} | ${cell(formatBefore(s.before))} | ${cell(formatAfter(s.after))} | ${cell(s.resultingAudioDurationMs)} | ${cell(boolLabel(s.minLengthViolation))} | ${cell(s.reasonCode)} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 발견 사항');
  lines.push('');
  if (issues.length === 0) {
    lines.push('발견 사항이 없습니다.');
  } else {
    lines.push('| 심각도 | 코드 | 클립 | 메시지 |');
    lines.push('| --- | --- | --- | --- |');
    for (const issue of issues) {
      lines.push(
        `| ${cell(statusLabel(issue.severity))} | ${cell(issue.code)} | ${cell(issue.clipId)} | ${cell(issue.message)} |`,
      );
    }
  }
  lines.push('');

  return lines.join('\n');
}
