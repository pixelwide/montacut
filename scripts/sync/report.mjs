/**
 * 마크다운 검사 요약 렌더러.
 */

const STATUS_LABELS = {
  pass: '통과',
  warning: '경고',
  error: '오류',
};

function fmt(value, digits = 3) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-';
  return value.toFixed(digits);
}

function fmtMs(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-';
  return value.toFixed(2);
}

function fmtPercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-';
  return value.toFixed(4);
}

function escapeCell(value) {
  return String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
}

export function renderMarkdownReport(result) {
  const lines = [];
  const status = result?.status ?? 'error';
  const statusLabel = STATUS_LABELS[status] ?? status;
  const analysis = result?.analysis ?? {};
  const policy = analysis.policy ?? result?.plan?.policy ?? null;

  lines.push('# 싱크 드리프트 검사 리포트');
  lines.push('');
  lines.push(`- 상태: **${status}** (${statusLabel})`);
  lines.push(`- 권장 모드: \`${result?.mode ?? 'none'}\``);
  if (typeof analysis.clipLengthSec === 'number') {
    lines.push(`- 클립 길이: ${fmt(analysis.clipLengthSec)} s`);
  }
  if (policy) {
    lines.push(
      `- 정책: 허용 오프셋 ${fmt(policy.allowedOffsetMs, 2)} ms, 최대 스트레치 ${fmt(policy.maxStretchPercent, 4)}%, ` +
        `최소 구간 ${fmt(policy.minSegmentLengthSec, 2)} s, 피치 보존 ${policy.pitchPreserve ? '예' : '아니오'}`,
    );
  }
  lines.push('');

  lines.push('## 요약');
  lines.push('');
  lines.push('| 항목 | 값 |');
  lines.push('| --- | --- |');
  lines.push(`| 상태 | ${status} (${statusLabel}) |`);
  lines.push(`| 권장 모드 | \`${result?.mode ?? 'none'}\` |`);
  lines.push(`| 클립 길이 (s) | ${fmt(analysis.clipLengthSec)} |`);
  lines.push(`| 추정 드리프트 (ppm) | ${fmt(analysis.driftPpm, 2)} |`);
  lines.push(`| 초기 오프셋 (ms) | ${fmtMs(analysis.initialOffsetMs)} |`);
  lines.push(`| 단일 스트레치 비율 (%) | ${fmtPercent(analysis.stretchPercent)} |`);
  lines.push(`| 단일 스트레치 비율 (ratio) | ${fmt(analysis.stretchRatio, 6)} |`);
  lines.push(`| 허용 오프셋 (ms) | ${fmt(policy?.allowedOffsetMs, 2)} |`);
  lines.push(`| 최대 스트레치 비율 (%) | ${fmt(policy?.maxStretchPercent, 4)} |`);
  lines.push(`| 최소 구간 길이 (s) | ${fmt(policy?.minSegmentLengthSec, 2)} |`);
  lines.push(`| 피치 보존 | ${policy ? (policy.pitchPreserve ? '예' : '아니오') : '-'} |`);
  lines.push(`| 인라이어 수 | ${analysis.inlierCount ?? '-'} |`);
  lines.push(`| 아웃라이어 수 | ${analysis.outlierCount ?? '-'} |`);
  lines.push(`| 최대 인라이어 잔차 (ms) | ${fmtMs(analysis.maxInlierResidualMs)} |`);
  lines.push(`| offset-only 최대 잔여 오프셋 (ms) | ${fmtMs(analysis.offsetOnlyMaxResidualMs)} |`);
  lines.push(`| offset-only 충분 | ${analysis.offsetOnlySufficient === undefined ? '-' : analysis.offsetOnlySufficient ? '예' : '아니오'} |`);
  lines.push(`| 단일 스트레치 충분 | ${analysis.singleStretchSufficient === undefined ? '-' : analysis.singleStretchSufficient ? '예' : '아니오'} |`);
  lines.push('');

  lines.push('## 이슈');
  lines.push('');
  const issues = Array.isArray(result?.issues) ? result.issues : [];
  if (issues.length === 0) {
    lines.push('이슈 없음.');
  } else {
    for (const issue of issues) {
      lines.push(`- [${issue.severity}] \`${issue.code}\` ${escapeCell(issue.message ?? '')}`);
    }
  }
  lines.push('');

  lines.push('## 포인트별 잔차');
  lines.push('');
  const points = Array.isArray(result?.points) ? result.points : [];
  if (points.length === 0) {
    lines.push('포인트 없음.');
  } else {
    lines.push('| # | 영상 (s) | 오디오 (s) | 오프셋 (ms) | 신뢰도 | 잔차 (ms) | 판정 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const point of points) {
      lines.push(
        `| ${point.index} | ${fmt(point.videoSec)} | ${fmt(point.audioSec)} | ${fmtMs(point.offsetMs)} | ` +
          `${fmt(point.confidence, 3)} | ${fmtMs(point.residualMs)} | ${point.isOutlier ? 'outlier' : 'inlier'} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 검출된 아웃라이어');
  lines.push('');
  const outliers = Array.isArray(result?.outliers) ? result.outliers : [];
  if (outliers.length === 0) {
    lines.push('아웃라이어 없음.');
  } else {
    lines.push('| # | 영상 (s) | 오디오 (s) | 오프셋 (ms) | 잔차 (ms) | 신뢰도 |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const outlier of outliers) {
      lines.push(
        `| ${outlier.index} | ${fmt(outlier.videoSec)} | ${fmt(outlier.audioSec)} | ${fmtMs(outlier.offsetMs)} | ` +
          `${fmtMs(outlier.residualMs)} | ${fmt(outlier.confidence, 3)} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 구간 비교표');
  lines.push('');
  const segments = Array.isArray(result?.segments) ? result.segments : [];
  if (segments.length === 0) {
    lines.push('구간 없음.');
  } else {
    lines.push(
      '| 구간 | 시작 (s) | 끝 (s) | 길이 (s) | 보정 방식 | 스트레치 비율 | 스트레치 (%) | ' +
        '시작 오프셋 (ms) | 끝 오프셋 (ms) | 예상 잔여 오프셋 (ms) | 포인트 수 |',
    );
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const segment of segments) {
      lines.push(
        `| ${segment.index} | ${fmt(segment.startSec)} | ${fmt(segment.endSec)} | ${fmt(segment.lengthSec)} | ` +
          `${segment.correction ?? '-'} | ${fmt(segment.stretchRatio, 6)} | ${fmtPercent(segment.stretchPercent)} | ` +
          `${fmtMs(segment.startOffsetMs)} | ${fmtMs(segment.endOffsetMs)} | ` +
          `${fmtMs(segment.expectedResidualOffsetMs)} | ${segment.pointCount ?? '-'} |`,
      );
    }
  }
  lines.push('');

  return lines.join('\n');
}
