/**
 * 판정 결과를 JSON 문자열과 마크다운 요약으로 변환한다.
 */

function fmt(value, digits = 3) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '-';
  const text = Number(value).toFixed(digits);
  return text === '-0.000' || /^-0(\.0+)?$/.test(text) ? text.slice(1) : text;
}

function escapeCell(value) {
  return String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
}

export function toJsonReport(result) {
  return JSON.stringify(result, null, 2);
}

export function renderMarkdown(result) {
  const ref = result.reference;
  const lines = [];

  lines.push('# 멀티캠 동기화 검사 요약');
  lines.push('');
  lines.push(`- 기준 클립: \`${ref.id}\` (${ref.fps} fps, 시작 ${ref.startTimecodeFrame}프레임, 길이 ${ref.lengthFrames}프레임, ${ref.sampleRate} Hz)`);
  lines.push(`- 허용 오차: ${result.toleranceMs} ms`);
  lines.push(`- 드리프트 경고 기준: ${result.driftTolerancePpm} ppm`);
  lines.push(`- 결과: 총 ${result.summary.total}개 · 통과 ${result.summary.passed} · 경고 ${result.summary.warnings} · 차단 ${result.summary.blocked}`);
  lines.push('');
  lines.push('| 클립 | 판정 | 오프셋(ms) | 드리프트(ppm) | 최대 잔차(ms) | RMS 잔차(ms) | 제안 시작 프레임 | 사유 |');
  lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |');

  for (const clip of result.clips) {
    const m = clip.metrics;
    const reasonText = clip.reasons.length
      ? clip.reasons.map((r) => r.message).join(' / ')
      : '없음';
    lines.push(
      `| ${escapeCell(clip.id)} | ${clip.verdictKo} | ${fmt(m.offsetMs)} | ${fmt(m.driftPpm)} | ${fmt(m.maxResidualMs)} | ${fmt(m.rmsResidualMs)} | ${m.proposedStartFrame} | ${escapeCell(reasonText)} |`,
    );
  }

  lines.push('');
  lines.push('## 클립별 상세');
  lines.push('');

  for (const clip of result.clips) {
    const m = clip.metrics;
    lines.push(`### ${clip.id} — ${clip.verdictKo}`);
    lines.push('');
    lines.push(`- 상태 코드: \`${clip.status}\``);
    lines.push(`- 마커 수: ${m.markerCount}`);
    lines.push(`- 잠금 여부: ${clip.locked ? '잠금' : '해제'} (기존 시작 ${clip.existingStartFrame}프레임)`);
    lines.push(`- fps 불일치: ${m.fpsMismatch ? '예' : '아니오'} (프레임 환산 오차 ${fmt(m.frameConversionErrorFrames)}프레임)`);
    lines.push(`- 제안 구간: ${m.proposedStartFrame}–${m.proposedEndFrame}프레임 (기준 끝 ${m.referenceEndFrame}프레임)`);
    if (m.overlaps.length > 0) {
      lines.push(`- 겹침: ${m.overlaps.map((o) => `${o.with}와 ${o.frames}프레임`).join(', ')}`);
    }
    if (clip.reasons.length === 0) {
      lines.push('- 사유: 없음 (허용 오차 이내 통과)');
    } else {
      lines.push('- 사유:');
      for (const reason of clip.reasons) {
        lines.push(`  - [${reason.code}] ${reason.message}`);
      }
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}
