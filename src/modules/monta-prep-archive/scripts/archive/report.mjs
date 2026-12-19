/**
 * 검사 결과를 마크다운 리포트와 JSON 문자열로 변환한다.
 */

import { KINDS } from './schema.mjs';

const STATUS_LABEL = {
  restorable: '복원 가능',
  restorable_with_warnings: '복원 가능(경고 있음)',
  blocked: '복원 불가',
};

const SEVERITY_LABEL = {
  block: '차단',
  warn: '경고',
};

const KIND_LABEL = {
  project: '프로젝트',
  media: '미디어',
  proxy: '프록시',
  render: '렌더',
  cache: '캐시',
};

function cell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

/**
 * @param {ReturnType<import('./inspect.js').inspect>} result
 * @returns {string} 마크다운 리포트
 */
export function toMarkdown(result) {
  const lines = [];
  lines.push('# 몬타컷 아카이브 무결성 검사 리포트');
  lines.push('');
  lines.push('## 판정 요약');
  lines.push('');
  lines.push(`- 판정: **${STATUS_LABEL[result.status] ?? result.status}**`);
  lines.push(`- 복원 가능 여부: ${result.restorable ? '예' : '아니오'}`);
  lines.push(`- 차단 ${result.counts.block}건, 경고 ${result.counts.warn}건`);
  lines.push(`- 스키마 오류 ${result.schemaErrors.length}건`);
  lines.push(`- 누락 ${result.missing.length}건, 손상 ${result.corrupted.length}건, 고아 ${result.orphans.length}건`);
  lines.push('');

  lines.push('## 이슈 목록');
  lines.push('');
  if (result.issues.length === 0) {
    lines.push('이슈가 없습니다.');
  } else {
    lines.push('| 등급 | 코드 | 경로 | 메시지 |');
    lines.push('| --- | --- | --- | --- |');
    for (const issue of result.issues) {
      lines.push(`| ${SEVERITY_LABEL[issue.severity] ?? issue.severity} | ${cell(issue.code)} | ${cell(issue.path)} | ${cell(issue.message)} |`);
    }
  }
  lines.push('');

  lines.push('## 누락 파일');
  lines.push('');
  if (result.missing.length === 0) {
    lines.push('없음');
  } else {
    lines.push('| 경로 | 종류 | 필수 | 등급 | 허용 |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const m of result.missing) {
      lines.push(`| ${cell(m.path)} | ${KIND_LABEL[m.kind] ?? m.kind} | ${m.required ? '예' : '아니오'} | ${m.severity === 'none' ? '허용' : SEVERITY_LABEL[m.severity] ?? m.severity} | ${m.allowed ? '예' : '아니오'} |`);
    }
  }
  lines.push('');

  lines.push('## 손상 파일');
  lines.push('');
  if (result.corrupted.length === 0) {
    lines.push('없음');
  } else {
    lines.push('| 경로 | 종류 | 사유 | 기대 크기 | 실제 크기 | 기대 sha256 | 실제 sha256 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const c of result.corrupted) {
      lines.push(`| ${cell(c.path)} | ${KIND_LABEL[c.kind] ?? c.kind} | ${cell(c.reasons.join(', '))} | ${c.expectedSize} | ${c.actualSize} | ${cell(c.expectedSha256)} | ${cell(c.actualSha256)} |`);
    }
  }
  lines.push('');

  lines.push('## 고아 파일');
  lines.push('');
  if (result.orphans.length === 0) {
    lines.push('없음');
  } else {
    for (const path of result.orphans) {
      lines.push(`- ${path}`);
    }
  }
  if (result.ignoredOrphans.length > 0) {
    lines.push('');
    lines.push(`제외된 고아 파일(무시 접두사): ${result.ignoredOrphans.length}건`);
    for (const path of result.ignoredOrphans) {
      lines.push(`- ${path}`);
    }
  }
  lines.push('');

  lines.push('## 종류별 요약');
  lines.push('');
  lines.push('| 종류 | 매니페스트 | 존재 | 누락 | 캐시 허용 누락 | 손상 | 기대 바이트 | 실제 바이트 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const kind of KINDS) {
    const s = result.summaryByKind[kind];
    lines.push(`| ${KIND_LABEL[kind]} (${kind}) | ${s.manifestCount} | ${s.present} | ${s.missing} | ${s.missingAllowed} | ${s.corrupted} | ${s.bytesExpected} | ${s.bytesActual} |`);
  }
  lines.push('');

  lines.push('## 스키마 오류');
  lines.push('');
  if (result.schemaErrors.length === 0) {
    lines.push('없음');
  } else {
    for (const e of result.schemaErrors) {
      lines.push(`- [${e.code}] ${e.message}`);
    }
  }
  lines.push('');

  return lines.join('\n');
}

/**
 * JSON 결과 문자열.
 */
export function toJson(result, pretty = true) {
  return JSON.stringify(result, null, pretty ? 2 : 0);
}
