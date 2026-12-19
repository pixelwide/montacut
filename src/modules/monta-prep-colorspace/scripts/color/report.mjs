import { STATUS_LABELS } from './constants.mjs';

function escapeCell(value) {
  const text = value == null ? '' : String(value);
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function statusLabel(status) {
  return STATUS_LABELS[status] ?? status;
}

export function renderMarkdown(report) {
  const lines = [];
  const { project, summary } = report;

  lines.push('# 몬타컷 색공간·감마 정합 검사 결과');
  lines.push('');
  lines.push(`- 전체 상태: **${statusLabel(report.status)}** (${report.status})`);
  if (project.name) {
    lines.push(`- 프로젝트: ${project.name}`);
  }
  lines.push(`- 작업 색공간: ${project.workingColorspace}`);
  lines.push(
    `- 내보내기: ${project.export.colorspace} / ${project.export.transfer} / ${project.export.range} / ${project.export.bitDepth}비트`,
  );
  lines.push(`- 디더링 정책: ${project.export.dithering}`);
  lines.push(`- 톤매핑 정책: ${project.tonemapping}`);
  lines.push(`- 로그 변환 정책: ${project.logConversion}`);
  lines.push('');

  lines.push('## 요약');
  lines.push('');
  lines.push('| 구분 | 수 |');
  lines.push('| --- | ---: |');
  lines.push(`| 전체 클립 | ${summary.total} |`);
  lines.push(`| 통과 | ${summary.pass} |`);
  lines.push(`| 경고 | ${summary.warning} |`);
  lines.push(`| 오류 | ${summary.error} |`);
  lines.push(`| 오류 사유 | ${summary.errorReasons} |`);
  lines.push(`| 경고 사유 | ${summary.warningReasons} |`);
  lines.push('');

  lines.push('## 클립별 판정');
  lines.push('');
  lines.push(
    '| 클립 ID | 상태 | 색공간 | 전송함수 | 범위 | 비트심도 | 사유 코드 |',
  );
  lines.push('| --- | --- | --- | --- | --- | ---: | --- |');

  if (report.clips.length === 0) {
    lines.push('| (클립 없음) | - | - | - | - | - | - |');
  } else {
    for (const clip of report.clips) {
      const codes =
        clip.reasons.length === 0
          ? '-'
          : clip.reasons.map((reason) => reason.code).join(', ');
      lines.push(
        `| ${escapeCell(clip.id)} | ${statusLabel(clip.status)} | ${escapeCell(clip.plan.source.colorspace)} | ${escapeCell(clip.plan.source.transfer)} | ${escapeCell(clip.plan.source.range)} | ${escapeCell(clip.plan.source.bitDepth)} | ${escapeCell(codes)} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 클립별 상세');
  lines.push('');

  if (report.clips.length === 0) {
    lines.push('검사할 클립이 없습니다.');
    lines.push('');
  }

  for (const clip of report.clips) {
    lines.push(`### ${clip.id} — ${statusLabel(clip.status)}`);
    lines.push('');
    lines.push(
      `- 소스: ${clip.plan.source.colorspace} / ${clip.plan.source.transfer} / ${clip.plan.source.range} / ${clip.plan.source.bitDepth}비트 / HDR 메타 ${clip.plan.source.hdrMetadata ? '있음' : '없음'}`,
    );
    lines.push(
      `- 대상: ${clip.plan.target.colorspace} / ${clip.plan.target.transfer} / ${clip.plan.target.range} / ${clip.plan.target.bitDepth}비트`,
    );
    lines.push('');

    lines.push('사유:');
    if (clip.reasons.length === 0) {
      lines.push('- 없음');
    } else {
      for (const reason of clip.reasons) {
        lines.push(
          `- [${reason.severity}] ${reason.code} — ${reason.message}`,
        );
      }
    }
    lines.push('');

    lines.push('변환 계획:');
    if (clip.plan.steps.length === 0) {
      lines.push('1. 변환 단계 없음');
    } else {
      for (const step of clip.plan.steps) {
        const policy = step.policy != null ? ` / 정책 ${step.policy}` : '';
        lines.push(
          `${step.order}. [${step.status}] ${step.type}: ${step.from} → ${step.to}${policy} — ${step.note}`,
        );
      }
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function renderJson(report) {
  return JSON.stringify(report, null, 2);
}
