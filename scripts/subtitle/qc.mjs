/**
 * 자막 QC 규칙 엔진, 점수 계산, 마크다운/JSON 리포트.
 * 의존성 없는 순수 ESM 모듈.
 */
import { validateInput, resolveSettings } from './qc-schema.mjs';

export const TOOL_NAME = 'montacut-subtitle-qc';
export const TOOL_VERSION = '0.1.0';

export const SEVERITY = Object.freeze({
  BLOCKING: 'blocking',
  WARNING: 'warning',
});

export const RULES = Object.freeze({
  START_NOT_BEFORE_END: {
    code: 'START_NOT_BEFORE_END',
    severity: SEVERITY.BLOCKING,
    label: '시작 시각이 끝 시각보다 빠르지 않음',
  },
  OVERLAP: {
    code: 'OVERLAP',
    severity: SEVERITY.BLOCKING,
    label: '큐 겹침',
  },
  EMPTY_TEXT: {
    code: 'EMPTY_TEXT',
    severity: SEVERITY.BLOCKING,
    label: '빈 텍스트',
  },
  DURATION_TOO_SHORT: {
    code: 'DURATION_TOO_SHORT',
    severity: SEVERITY.WARNING,
    label: '표시 시간 부족',
  },
  CPS_TOO_HIGH: {
    code: 'CPS_TOO_HIGH',
    severity: SEVERITY.WARNING,
    label: '최대 CPS 초과',
  },
  GAP_TOO_SHORT: {
    code: 'GAP_TOO_SHORT',
    severity: SEVERITY.WARNING,
    label: '큐 간 간격 부족',
  },
  CORRECTION_SUGGESTED: {
    code: 'CORRECTION_SUGGESTED',
    severity: SEVERITY.WARNING,
    label: '교정 사전 일치',
  },
  BANNED_PHRASE: {
    code: 'BANNED_PHRASE',
    severity: SEVERITY.WARNING,
    label: '금지 표현 포함',
  },
  REPEATED_TEXT: {
    code: 'REPEATED_TEXT',
    severity: SEVERITY.WARNING,
    label: '같은 텍스트 연속 반복',
  },
  MISSING_SPEAKER: {
    code: 'MISSING_SPEAKER',
    severity: SEVERITY.WARNING,
    label: '화자 표기 누락',
  },
});

export const SCORE_WEIGHTS = Object.freeze({
  [SEVERITY.BLOCKING]: 15,
  [SEVERITY.WARNING]: 5,
});

const RULE_ORDER = Object.values(RULES).map((rule) => rule.code);

const round2 = (value) => Math.round(value * 100) / 100;

/** 공백을 제외한 문자(코드 포인트) 수 */
export function countVisibleChars(text) {
  return Array.from(text.replace(/\s/g, '')).length;
}

/** 반복 비교용 텍스트 정규화 */
export function normalizeText(text) {
  return text.trim().replace(/\s+/g, ' ');
}

function makeIssue(rule, cueId, message, extra = {}) {
  return {
    cueId,
    code: rule.code,
    severity: rule.severity,
    message,
    ...extra,
  };
}

function gradeForScore(score) {
  if (score >= 90) return '양호';
  if (score >= 70) return '주의';
  return '불량';
}

/**
 * 입력을 검증하고 QC 결과 객체를 반환한다.
 * 스키마 오류 시 SubtitleValidationError를 던진다.
 * @param {unknown} input
 * @returns {object}
 */
export function analyzeSubtitle(input) {
  const validation = validateInput(input);
  if (!validation.ok) {
    const error = new Error(
      `입력 검증 실패:\n- ${validation.errors.join('\n- ')}`,
    );
    error.name = 'SubtitleValidationError';
    error.errors = validation.errors;
    throw error;
  }

  const settings = resolveSettings(input.settings);
  const cues = input.cues;

  // 큐별 결과 골격 (입력 순서 유지)
  const cueResults = cues.map((cue) => {
    const durationMs = cue.endMs - cue.startMs;
    const charCount = countVisibleChars(cue.text);
    const cps =
      durationMs > 0 ? round2(charCount / (durationMs / 1000)) : null;
    return {
      id: cue.id,
      startMs: cue.startMs,
      endMs: cue.endMs,
      text: cue.text,
      speaker: cue.speaker ?? null,
      durationMs,
      charCount,
      cps,
      status: 'ok',
      issues: [],
    };
  });

  const byId = new Map(cueResults.map((cue) => [cue.id, cue]));
  const corrections = [];

  // ---- 규칙 1: 시작 >= 끝 (차단) ----
  cues.forEach((cue) => {
    if (cue.startMs >= cue.endMs) {
      byId.get(cue.id).issues.push(
        makeIssue(
          RULES.START_NOT_BEFORE_END,
          cue.id,
          `큐 시작 시각(${cue.startMs}ms)이 끝 시각(${cue.endMs}ms)보다 빠르지 않습니다.`,
          { startMs: cue.startMs, endMs: cue.endMs },
        ),
      );
    }
  });

  // ---- 규칙 2·5: 겹침(차단), 간격 부족(경고) ----
  const sorted = cues
    .map((cue, index) => ({ cue, index }))
    .sort(
      (a, b) =>
        a.cue.startMs - b.cue.startMs ||
        a.cue.endMs - b.cue.endMs ||
        a.index - b.index,
    );

  let active = null; // 지금까지 가장 늦게 끝나는 큐
  for (const entry of sorted) {
    const cue = entry.cue;
    if (active !== null) {
      if (cue.startMs < active.endMs) {
        const overlapMs = active.endMs - cue.startMs;
        byId.get(cue.id).issues.push(
          makeIssue(
            RULES.OVERLAP,
            cue.id,
            `이전 큐 ${active.id}와(과) ${overlapMs}ms 겹칩니다.`,
            { relatedCueId: active.id, overlapMs },
          ),
        );
      } else {
        const gapMs = cue.startMs - active.endMs;
        if (gapMs < settings.minGapMs) {
          byId.get(cue.id).issues.push(
            makeIssue(
              RULES.GAP_TOO_SHORT,
              cue.id,
              `이전 큐 ${active.id}와의 간격이 ${gapMs}ms로 최소 ${settings.minGapMs}ms보다 짧습니다.`,
              { relatedCueId: active.id, gapMs, minGapMs: settings.minGapMs },
            ),
          );
        }
      }
    }
    if (active === null || cue.endMs > active.endMs) {
      active = cue;
    }
  }

  // ---- 규칙 3·4·6·7·8·10: 큐 단위 검사 ----
  const correctionEntries = Object.entries(settings.corrections).sort(
    (a, b) => b[0].length - a[0].length,
  );
  const bannedPhrases = [...new Set(settings.bannedPhrases)];

  cues.forEach((cue) => {
    const result = byId.get(cue.id);
    const text = cue.text;

    // 빈 텍스트 (차단)
    if (text.trim().length === 0) {
      result.issues.push(
        makeIssue(
          RULES.EMPTY_TEXT,
          cue.id,
          '자막 텍스트가 비어 있거나 공백만 있습니다.',
        ),
      );
    }

    // 표시 시간 부족 (경고)
    const durationMs = cue.endMs - cue.startMs;
    if (durationMs > 0 && durationMs < settings.minDurationMs) {
      result.issues.push(
        makeIssue(
          RULES.DURATION_TOO_SHORT,
          cue.id,
          `표시 시간이 ${durationMs}ms로 최소 ${settings.minDurationMs}ms보다 짧습니다.`,
          { durationMs, minDurationMs: settings.minDurationMs },
        ),
      );
    }

    // CPS 초과 (경고)
    if (durationMs > 0 && result.charCount > 0) {
      const rawCps = result.charCount / (durationMs / 1000);
      if (rawCps > settings.maxCps) {
        result.issues.push(
          makeIssue(
            RULES.CPS_TOO_HIGH,
            cue.id,
            `읽기 속도가 ${round2(rawCps)}자/초로 최대 ${settings.maxCps}자/초를 초과합니다.`,
            {
              cps: round2(rawCps),
              maxCps: settings.maxCps,
              charCount: result.charCount,
              durationMs,
            },
          ),
        );
      }
    }

    // 교정 사전 일치 (경고 + 교정 제안)
    let correctedText = text;
    for (const [wrong, right] of correctionEntries) {
      correctedText = correctedText.split(wrong).join(right);
    }
    for (const [wrong, right] of correctionEntries) {
      if (!text.includes(wrong)) continue;
      const count = text.split(wrong).length - 1;
      result.issues.push(
        makeIssue(
          RULES.CORRECTION_SUGGESTED,
          cue.id,
          `교정 사전에 "${wrong}"이(가) 있습니다. "${right}"(으)로 교정을 제안합니다.`,
          { wrong, right, count, suggestion: correctedText },
        ),
      );
      corrections.push({
        cueId: cue.id,
        wrong,
        right,
        count,
        suggestion: correctedText,
      });
    }

    // 금지 표현 (경고)
    for (const phrase of bannedPhrases) {
      if (text.includes(phrase)) {
        result.issues.push(
          makeIssue(
            RULES.BANNED_PHRASE,
            cue.id,
            `금지 표현 "${phrase}"이(가) 포함되어 있습니다.`,
            { phrase },
          ),
        );
      }
    }

    // 화자 표기 누락 (경고, 설정 시)
    if (
      settings.requireSpeaker &&
      (typeof cue.speaker !== 'string' || cue.speaker.trim().length === 0)
    ) {
      result.issues.push(
        makeIssue(
          RULES.MISSING_SPEAKER,
          cue.id,
          '화자 표기가 누락되었습니다.',
        ),
      );
    }
  });

  // ---- 규칙 9: 같은 텍스트 연속 반복 (경고) ----
  let prevNormalized = null;
  let prevCueId = null;
  cues.forEach((cue) => {
    const normalized = normalizeText(cue.text);
    if (normalized.length > 0 && prevNormalized === normalized) {
      byId.get(cue.id).issues.push(
        makeIssue(
          RULES.REPEATED_TEXT,
          cue.id,
          `이전 큐 ${prevCueId}와(과) 텍스트가 동일하게 반복됩니다.`,
          { relatedCueId: prevCueId },
        ),
      );
    }
    prevNormalized = normalized;
    prevCueId = cue.id;
  });

  // ---- 상태·집계·점수 ----
  let blockingCount = 0;
  let warningCount = 0;
  let affectedCues = 0;
  const allIssues = [];

  for (const result of cueResults) {
    result.issues.sort(
      (a, b) => RULE_ORDER.indexOf(a.code) - RULE_ORDER.indexOf(b.code),
    );
    const blocking = result.issues.filter(
      (issue) => issue.severity === SEVERITY.BLOCKING,
    ).length;
    const warning = result.issues.filter(
      (issue) => issue.severity === SEVERITY.WARNING,
    ).length;
    blockingCount += blocking;
    warningCount += warning;
    if (result.issues.length > 0) affectedCues += 1;
    result.status =
      blocking > 0 ? SEVERITY.BLOCKING : warning > 0 ? SEVERITY.WARNING : 'ok';
    allIssues.push(...result.issues);
  }

  const rawScore =
    100 -
    blockingCount * SCORE_WEIGHTS[SEVERITY.BLOCKING] -
    warningCount * SCORE_WEIGHTS[SEVERITY.WARNING];
  const score = Math.max(0, rawScore);

  return {
    tool: TOOL_NAME,
    version: TOOL_VERSION,
    score,
    grade: gradeForScore(score),
    summary: {
      cueCount: cueResults.length,
      blockingCount,
      warningCount,
      totalIssues: blockingCount + warningCount,
      affectedCues,
      score,
      grade: gradeForScore(score),
    },
    settings,
    cues: cueResults,
    issues: allIssues,
    corrections,
  };
}

function escapeCell(value) {
  return String(value ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

const severityLabel = (severity) =>
  severity === SEVERITY.BLOCKING ? '차단' : '경고';

/**
 * QC 결과를 마크다운 리포트 문자열로 변환한다.
 * @param {object} result analyzeSubtitle 반환값
 * @returns {string}
 */
export function formatMarkdownReport(result) {
  const lines = [];
  lines.push('# 자막 품질 검사 리포트');
  lines.push('');
  lines.push('## 요약');
  lines.push('');
  lines.push('| 항목 | 값 |');
  lines.push('| --- | --- |');
  lines.push(`| 품질 점수 | ${result.score} / 100 (${result.grade}) |`);
  lines.push(`| 검사 큐 수 | ${result.summary.cueCount} |`);
  lines.push(`| 차단 | ${result.summary.blockingCount} |`);
  lines.push(`| 경고 | ${result.summary.warningCount} |`);
  lines.push(`| 문제 있는 큐 | ${result.summary.affectedCues} |`);
  lines.push('');

  lines.push('## 큐별 문제 목록');
  lines.push('');
  const problematic = result.cues.filter((cue) => cue.issues.length > 0);
  if (problematic.length === 0) {
    lines.push('모든 큐가 규칙을 통과했습니다.');
  } else {
    for (const cue of problematic) {
      const statusText = severityLabel(cue.status);
      lines.push(`### ${escapeCell(cue.id)} (${statusText})`);
      lines.push('');
      for (const issue of cue.issues) {
        lines.push(
          `- [${severityLabel(issue.severity)}] \`${issue.code}\`: ${escapeCell(issue.message)}`,
        );
      }
      lines.push('');
    }
  }
  lines.push('');

  lines.push('## 교정 제안 표');
  lines.push('');
  if (result.corrections.length === 0) {
    lines.push('교정 제안이 없습니다.');
  } else {
    lines.push('| 큐 ID | 틀린 표현 | 올바른 표현 | 횟수 | 교정 제안 텍스트 |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const row of result.corrections) {
      lines.push(
        `| ${escapeCell(row.cueId)} | ${escapeCell(row.wrong)} | ${escapeCell(row.right)} | ${row.count} | ${escapeCell(row.suggestion)} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 판정 기준');
  lines.push('');
  lines.push(
    `- 품질 점수 = 100 - (차단 ${SCORE_WEIGHTS[SEVERITY.BLOCKING]}점 × 건수) - (경고 ${SCORE_WEIGHTS[SEVERITY.WARNING]}점 × 건수), 최소 0점`,
  );
  lines.push('- 등급: 90점 이상 양호, 70점 이상 주의, 그 미만 불량');
  lines.push('- 결과는 검수용 제안이며 자동 반영되지 않습니다.');
  lines.push('');

  return lines.join('\n');
}

/**
 * QC 결과를 보기 좋은 JSON 문자열로 직렬화한다.
 * @param {object} result
 * @returns {string}
 */
export function serializeResult(result) {
  return JSON.stringify(result, null, 2);
}
