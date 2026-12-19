/**
 * 검사 실행, 세그먼트별 판정 JSON 조립, 마크다운 요약 생성.
 */

import { normalizeInput } from './schema.mjs';
import {
  SEVERITY,
  checkDuplicateIds,
  checkSameSpeakerOverlaps,
  checkSegmentBasics,
  checkSimultaneousSpeech,
  checkSpeakersAndTransitions,
  checkWords,
  segmentDuration,
} from './checks.mjs';

export const TOOL_NAME = 'cb-montaspeaker';
export const TOOL_VERSION = '0.1.0';

function mergeIssues(target, additions) {
  if (!additions) return;
  for (const issue of additions) target.push(issue);
}

function statusForIssues(issues) {
  let hasWarning = false;
  for (const issue of issues) {
    if (issue.severity === SEVERITY.ERROR) return 'error';
    if (issue.severity === SEVERITY.WARNING) hasWarning = true;
  }
  return hasWarning ? 'warning' : 'pass';
}

function computeUnionMs(intervals) {
  if (intervals.length === 0) return 0;
  const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  let total = 0;
  let currentStart = sorted[0].startMs;
  let currentEnd = sorted[0].endMs;
  for (let i = 1; i < sorted.length; i += 1) {
    const interval = sorted[i];
    if (interval.startMs <= currentEnd) {
      currentEnd = Math.max(currentEnd, interval.endMs);
    } else {
      total += currentEnd - currentStart;
      currentStart = interval.startMs;
      currentEnd = interval.endMs;
    }
  }
  total += currentEnd - currentStart;
  return total;
}

/**
 * 정규화된 입력에 대해 전체 검사를 수행하고 보고서 객체를 반환한다.
 * @param {object} rawInput
 */
export function analyze(rawInput) {
  const input = normalizeInput(rawInput);
  const { timeline, policy, segments } = input;

  const basicsIssues = new Map();
  const wordIssues = new Map();
  const wordMetrics = new Map();

  for (const segment of segments) {
    const basics = checkSegmentBasics(segment, timeline, policy);
    const words = checkWords(segment, policy);
    basicsIssues.set(segment.sourceIndex, basics);
    wordIssues.set(segment.sourceIndex, words.issues);
    wordMetrics.set(segment.sourceIndex, words.metrics);
  }

  const duplicateIssues = checkDuplicateIds(segments);
  const sameSpeakerIssues = checkSameSpeakerOverlaps(segments, policy);
  const simultaneous = checkSimultaneousSpeech(segments);
  const speakerTransition = checkSpeakersAndTransitions(segments, policy);

  const segmentReports = [];
  const allIssues = [];
  const speakerMap = new Map();

  for (const segment of segments) {
    const issues = [];
    mergeIssues(issues, basicsIssues.get(segment.sourceIndex));
    mergeIssues(issues, wordIssues.get(segment.sourceIndex));
    mergeIssues(issues, duplicateIssues.get(segment.id));
    mergeIssues(issues, sameSpeakerIssues.get(segment.id));
    mergeIssues(issues, simultaneous.issuesBySegment.get(segment.id));
    mergeIssues(issues, speakerTransition.issuesBySegment.get(segment.id));

    const status = statusForIssues(issues);
    const durationMs = segmentDuration(segment);
    const metrics = wordMetrics.get(segment.sourceIndex);
    const crossesCutBoundary = issues.some(
      (issue) => issue.code === 'SEGMENT_CROSSES_CUT_BOUNDARY',
    );
    const simultaneousWith = issues
      .filter((issue) => issue.code === 'SIMULTANEOUS_SPEECH')
      .map((issue) => issue.details.otherSegmentId);

    segmentReports.push({
      id: segment.id,
      startMs: segment.startMs,
      endMs: segment.endMs,
      durationMs,
      speakerId: segment.speakerId,
      text: segment.text,
      status,
      issueCodes: [...new Set(issues.map((issue) => issue.code))],
      issues,
      metrics: {
        wordCount: metrics.wordCount,
        lowConfidenceWordCount: metrics.lowConfidenceWordCount,
        lowConfidenceRatio: metrics.lowConfidenceRatio,
        crossesCutBoundary,
        simultaneousWith: [...new Set(simultaneousWith)].sort(),
      },
    });

    for (const issue of issues) {
      allIssues.push({ segmentId: segment.id, ...issue });
    }

    if (!speakerMap.has(segment.speakerId)) {
      speakerMap.set(segment.speakerId, {
        speakerId: segment.speakerId,
        segmentCount: 0,
        speechMs: 0,
        intervals: [],
        transitionCount: 0,
        turnStartCount: 0,
        errorSegments: 0,
        warningSegments: 0,
      });
    }
    const stats = speakerMap.get(segment.speakerId);
    stats.segmentCount += 1;
    if (durationMs > 0) {
      stats.speechMs += durationMs;
      stats.intervals.push({ startMs: segment.startMs, endMs: segment.endMs });
    }
    if (status === 'error') stats.errorSegments += 1;
    if (status === 'warning') stats.warningSegments += 1;
  }

  for (const transition of speakerTransition.transitions) {
    const from = speakerMap.get(transition.fromSpeakerId);
    const to = speakerMap.get(transition.toSpeakerId);
    if (from) from.transitionCount += 1;
    if (to) {
      to.transitionCount += 1;
      to.turnStartCount += 1;
    }
  }

  const globalIssues = [...speakerTransition.globalIssues];
  for (const issue of globalIssues) {
    allIssues.push({ segmentId: null, ...issue });
  }

  const speakerStats = speakerTransition.speakerIds
    .map((speakerId) => {
      const stats = speakerMap.get(speakerId);
      const unionSpeechMs = computeUnionMs(stats.intervals);
      return {
        speakerId: stats.speakerId,
        segmentCount: stats.segmentCount,
        speechMs: stats.speechMs,
        unionSpeechMs,
        overlapMs: Math.max(0, stats.speechMs - unionSpeechMs),
        transitionCount: stats.transitionCount,
        turnStartCount: stats.turnStartCount,
        errorSegments: stats.errorSegments,
        warningSegments: stats.warningSegments,
      };
    })
    .sort((a, b) => a.speakerId.localeCompare(b.speakerId));

  const errorSegments = segmentReports.filter((s) => s.status === 'error').length;
  const warningSegments = segmentReports.filter((s) => s.status === 'warning').length;
  const passedSegments = segmentReports.filter((s) => s.status === 'pass').length;
  const errorIssues = allIssues.filter((i) => i.severity === SEVERITY.ERROR).length;
  const warningIssues = allIssues.filter((i) => i.severity === SEVERITY.WARNING).length;

  let status = 'pass';
  if (errorIssues > 0) status = 'error';
  else if (warningIssues > 0) status = 'warning';

  return {
    meta: {
      tool: TOOL_NAME,
      version: TOOL_VERSION,
      inputId: input.id,
      title: input.title,
      timeline: {
        durationMs: timeline.durationMs,
        cutBoundariesMs: [...timeline.cutBoundariesMs],
      },
      policy: { ...policy },
    },
    summary: {
      status,
      counts: {
        segments: segmentReports.length,
        passedSegments,
        warningSegments,
        errorSegments,
        errorIssues,
        warningIssues,
        speakers: speakerStats.length,
        transitions: speakerTransition.transitions.length,
      },
    },
    speakerStats,
    simultaneousRegions: simultaneous.regions,
    transitionStats: {
      totalTransitions: speakerTransition.transitions.length,
      rapidWindows: speakerTransition.rapidWindows,
    },
    segments: segmentReports,
    issues: allIssues,
  };
}

export function formatJson(report) {
  return `${JSON.stringify(report, null, 2)}\n`;
}

const STATUS_LABEL_KO = Object.freeze({
  pass: '통과',
  warning: '경고',
  error: '오류',
});

const SEVERITY_LABEL_KO = Object.freeze({
  error: '오류',
  warning: '경고',
});

function escapeCell(value) {
  return String(value)
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

function statusLabel(status) {
  return STATUS_LABEL_KO[status] ?? status;
}

function severityLabel(severity) {
  return SEVERITY_LABEL_KO[severity] ?? severity;
}

function seconds(ms) {
  return (ms / 1000).toFixed(2);
}

export function formatMarkdown(report) {
  const { meta, summary, speakerStats, simultaneousRegions, transitionStats, segments, issues } = report;
  const lines = [];

  lines.push(`# ${meta.title}`);
  lines.push('');
  lines.push(`- 입력 ID: \`${meta.inputId}\``);
  lines.push(`- 검사 도구: ${meta.tool} v${meta.version}`);
  lines.push(`- 타임라인 길이: ${meta.timeline.durationMs}ms`);
  lines.push(
    `- 컷 경계: ${
      meta.timeline.cutBoundariesMs.length > 0
        ? `${meta.timeline.cutBoundariesMs.map((b) => `${b}ms`).join(', ')}`
        : '없음'
    }`,
  );
  lines.push(`- 전체 판정: **${statusLabel(summary.status)}** (${summary.status})`);
  lines.push(
    `- 세그먼트: ${summary.counts.segments}개 (오류 ${summary.counts.errorSegments}, 경고 ${summary.counts.warningSegments}, 통과 ${summary.counts.passedSegments})`,
  );
  lines.push(
    `- 사유: 오류 ${summary.counts.errorIssues}건, 경고 ${summary.counts.warningIssues}건`,
  );
  lines.push(`- 화자 수: ${summary.counts.speakers}명 / 화자 전환: ${summary.counts.transitions}회`);
  lines.push('');

  lines.push('## 화자별 발화 통계');
  lines.push('');
  if (speakerStats.length === 0) {
    lines.push('화자가 없습니다.');
  } else {
    lines.push('| 화자 | 세그먼트 | 발화 시간(ms) | 발화 시간(s) | 겹침(ms) | 전환 관여 | 발화 시작 | 오류/경고 세그먼트 |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
    for (const speaker of speakerStats) {
      lines.push(
        `| ${escapeCell(speaker.speakerId)} | ${speaker.segmentCount} | ${speaker.speechMs} | ${seconds(speaker.speechMs)} | ${speaker.overlapMs} | ${speaker.transitionCount} | ${speaker.turnStartCount} | ${speaker.errorSegments}/${speaker.warningSegments} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 동시 발화 구간');
  lines.push('');
  if (simultaneousRegions.length === 0) {
    lines.push('동시 발화 구간이 없습니다.');
  } else {
    lines.push('| 시작(ms) | 종료(ms) | 길이(ms) | 화자 | 세그먼트 |');
    lines.push('| ---: | ---: | ---: | --- | --- |');
    for (const region of simultaneousRegions) {
      lines.push(
        `| ${region.startMs} | ${region.endMs} | ${region.durationMs} | ${escapeCell(region.speakerIds.join(', '))} | ${escapeCell(region.segmentIds.join(', '))} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 화자 전환 급증 구간');
  lines.push('');
  if (transitionStats.rapidWindows.length === 0) {
    lines.push('화자 전환이 급증한 구간이 없습니다.');
  } else {
    lines.push('| 시작(ms) | 종료(ms) | 전환 횟수 | 기준 | 세그먼트 |');
    lines.push('| ---: | ---: | ---: | --- | --- |');
    for (const win of transitionStats.rapidWindows) {
      lines.push(
        `| ${win.startMs} | ${win.endMs} | ${win.transitionCount} | ${win.threshold}회 / ${win.windowMs}ms | ${escapeCell(win.segmentIds.join(', '))} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 세그먼트별 판정');
  lines.push('');
  if (segments.length === 0) {
    lines.push('세그먼트가 없습니다.');
  } else {
    lines.push('| 세그먼트 | 시간(ms) | 화자 | 상태 | 사유 코드 | 텍스트 |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const segment of segments) {
      lines.push(
        `| ${escapeCell(segment.id)} | ${segment.startMs}~${segment.endMs} | ${escapeCell(segment.speakerId)} | ${statusLabel(segment.status)} | ${escapeCell(segment.issueCodes.join(', ') || '-')} | ${escapeCell(segment.text)} |`,
      );
    }
  }
  lines.push('');

  lines.push('## 오류·경고 상세');
  lines.push('');
  if (issues.length === 0) {
    lines.push('오류·경고가 없습니다.');
  } else {
    for (const issue of issues) {
      const target = issue.segmentId ?? '전체';
      lines.push(
        `- [${severityLabel(issue.severity)}] ${target} \`${issue.code}\` (${issue.label}): ${issue.message}`,
      );
    }
  }
  lines.push('');

  return `${lines.join('\n')}`;
}
