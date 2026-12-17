/**
 * 대본 문장-클립 배정 검증과 보고서 조립.
 */

import {
  SCHEMA_VERSION,
  SEVERITY_RANK,
  makeIssue,
  normalizeInput,
  round6,
} from './schema.mjs';
import {
  autoAssign,
  sentenceTagScore,
  sortClipsById,
  sortSentencesDeterministically,
  tagMatchScore,
} from './align.mjs';

const EPS = 1e-9;

function compareStrings(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function sortIssuesDeterministically(issues) {
  return [...issues].sort((a, b) => {
    const sev = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sev !== 0) return sev;
    const code = compareStrings(a.code, b.code);
    if (code !== 0) return code;
    const sid = compareStrings(a.sentenceId ?? '', b.sentenceId ?? '');
    if (sid !== 0) return sid;
    const cid = compareStrings(a.clipId ?? '', b.clipId ?? '');
    if (cid !== 0) return cid;
    return compareStrings(a.message, b.message);
  });
}

function sentenceStatus(reasons) {
  if (reasons.some((r) => r.severity === 'error')) return 'error';
  if (reasons.some((r) => r.severity === 'warning')) return 'warning';
  return 'pass';
}

function evaluateSentence(sentence, rawClipIds, clipById, policy, duplicateClips) {
  const reasons = [];
  const resolvedClips = [];

  for (const clipId of rawClipIds) {
    const clip = clipById.get(clipId);
    if (!clip) {
      reasons.push(
        makeIssue(
          'INPUT_UNKNOWN_ID',
          'error',
          `문장 ${sentence.id}이(가) 존재하지 않는 클립 id를 참조합니다: ${clipId}`,
          { sentenceId: sentence.id, clipId },
        ),
      );
    } else {
      resolvedClips.push(clip);
    }
  }

  for (const [clipId, info] of duplicateClips) {
    if (!info.sentenceIds.has(sentence.id)) continue;
    const inSentence = rawClipIds.filter((id) => id === clipId).length;
    reasons.push(
      makeIssue(
        'DUPLICATE_CLIP_ASSIGNMENT',
        'error',
        `클립 ${clipId}이(가) 총 ${info.count}회 중복 배정되었습니다(문장 ${sentence.id} 내 ${inSentence}회).`,
        { sentenceId: sentence.id, clipId },
      ),
    );
  }

  const clipCount = rawClipIds.length;
  const assignedDuration = resolvedClips.reduce((sum, clip) => sum + clip.durationSec, 0);
  const duration = sentence.durationSec;
  const coverageRatio = duration > 0 ? round6(assignedDuration / duration) : 0;
  const diffSec = round6(assignedDuration - duration);
  const diffRatio = duration > 0 ? round6((assignedDuration - duration) / duration) : 0;
  const tagScoreRaw = sentenceTagScore(sentence, resolvedClips);
  const tagScore = round6(tagScoreRaw);

  const coveredTags = new Set();
  for (const clip of resolvedClips) {
    for (const tag of clip.tags) coveredTags.add(tag);
  }
  const tagMatched = sentence.tags.filter((tag) => coveredTags.has(tag));
  const tagMissing = sentence.tags.filter((tag) => !coveredTags.has(tag));

  if (resolvedClips.length === 0) {
    reasons.push(
      makeIssue(
        'UNCOVERED_SENTENCE',
        'error',
        `문장 ${sentence.id}에 배정된 유효 클립이 없습니다.`,
        { sentenceId: sentence.id },
      ),
    );
  } else {
    if (clipCount < policy.minClipsPerSentence) {
      reasons.push(
        makeIssue(
          'TOO_FEW_CLIPS',
          'error',
          `문장 ${sentence.id}의 배정 클립 수 ${clipCount}이(가) 최소 ${policy.minClipsPerSentence}보다 적습니다.`,
          { sentenceId: sentence.id },
        ),
      );
    }
    if (clipCount > policy.maxClipsPerSentence) {
      reasons.push(
        makeIssue(
          'TOO_MANY_CLIPS',
          'error',
          `문장 ${sentence.id}의 배정 클립 수 ${clipCount}이(가) 최대 ${policy.maxClipsPerSentence}보다 많습니다.`,
          { sentenceId: sentence.id },
        ),
      );
    }

    if (duration > 0) {
      const tolerance = policy.lengthToleranceRatio;
      const lower = duration * (1 - tolerance);
      const upper = duration * (1 + tolerance);
      if (assignedDuration < lower - EPS) {
        reasons.push(
          makeIssue(
            'LENGTH_SHORTAGE',
            'error',
            `문장 ${sentence.id} 길이 부족: 배정 ${round6(assignedDuration)}초 < 허용 하한 ${round6(lower)}초.`,
            { sentenceId: sentence.id },
          ),
        );
      } else if (assignedDuration > upper + EPS) {
        reasons.push(
          makeIssue(
            'LENGTH_EXCESS',
            'error',
            `문장 ${sentence.id} 길이 초과: 배정 ${round6(assignedDuration)}초 > 허용 상한 ${round6(upper)}초.`,
            { sentenceId: sentence.id },
          ),
        );
      } else if (
        tolerance > 0 &&
        Math.abs(diffRatio) >= tolerance * 0.8 - EPS &&
        Math.abs(diffSec) > EPS
      ) {
        reasons.push(
          makeIssue(
            'TOLERANCE_BOUNDARY',
            'warning',
            `문장 ${sentence.id} 길이 오차 ${round6(Math.abs(diffRatio) * 100)}%가 허용 오차 ${round6(tolerance * 100)}%에 근접했습니다.`,
            { sentenceId: sentence.id },
          ),
        );
      }
    }

    if (tagScoreRaw + EPS < policy.minTagScore) {
      reasons.push(
        makeIssue(
          'TAG_MISMATCH',
          'error',
          `문장 ${sentence.id} 태그 일치 점수 ${tagScore}이(가) 최소 ${policy.minTagScore}보다 낮습니다.`,
          { sentenceId: sentence.id },
        ),
      );
    }
  }

  const sortedReasons = sortIssuesDeterministically(reasons);

  return {
    sentenceId: sentence.id,
    speaker: sentence.speaker,
    startSec: sentence.startSec,
    durationSec: sentence.durationSec,
    tags: [...sentence.tags],
    status: sentenceStatus(sortedReasons),
    clipIds: [...rawClipIds],
    clips: resolvedClips.map((clip) => ({
      clipId: clip.id,
      durationSec: clip.durationSec,
      tags: [...clip.tags],
      quality: clip.quality,
      locked: clip.locked,
      tagMatchScore: round6(tagMatchScore(clip, sentence)),
    })),
    clipCount,
    assignedDurationSec: round6(assignedDuration),
    coverageRatio,
    durationDiffSec: diffSec,
    durationDiffRatio: diffRatio,
    tagScore,
    tagMatched,
    tagMissing,
    reasons: sortedReasons,
  };
}

/**
 * 입력 객체를 분석해 결정적 보고서 객체를 반환한다.
 */
export function analyze(rawInput) {
  const normalized = normalizeInput(rawInput);
  const { inputId, title, sentences, clips, policy, plan, inputIssues } = normalized;

  const orderedSentences = sortSentencesDeterministically(sentences);
  const orderedClips = sortClipsById(clips);
  const clipById = new Map(orderedClips.map((clip) => [clip.id, clip]));
  const sentenceById = new Map(orderedSentences.map((s) => [s.id, s]));

  const globalIssues = [...inputIssues];
  let assignmentMode;
  let assignmentsMap;
  let unassignedClipIds;

  if (plan.mode === 'plan') {
    assignmentMode = 'plan';
    assignmentsMap = new Map(orderedSentences.map((s) => [s.id, []]));
    for (const entry of plan.entries) {
      if (!sentenceById.has(entry.sentenceId)) {
        globalIssues.push(
          makeIssue(
            'INPUT_UNKNOWN_ID',
            'error',
            `plan에 존재하지 않는 문장 id가 있습니다: ${entry.sentenceId}`,
            { sentenceId: entry.sentenceId },
          ),
        );
        continue;
      }
      assignmentsMap.get(entry.sentenceId).push(...entry.clipIds);
    }
    const assignedKnown = new Set();
    for (const list of assignmentsMap.values()) {
      for (const clipId of list) {
        if (clipById.has(clipId)) assignedKnown.add(clipId);
      }
    }
    unassignedClipIds = orderedClips
      .filter((clip) => !assignedKnown.has(clip.id))
      .map((clip) => clip.id);
  } else {
    assignmentMode = 'auto';
    const auto = autoAssign(orderedSentences, orderedClips, policy);
    assignmentsMap = auto.assignments;
    unassignedClipIds = auto.unassignedClipIds;
  }

  // 중복 배정 탐지 (존재하는 클립 id 기준)
  const occurrences = new Map();
  for (const sentence of orderedSentences) {
    for (const clipId of assignmentsMap.get(sentence.id) ?? []) {
      if (!clipById.has(clipId)) continue;
      if (!occurrences.has(clipId)) occurrences.set(clipId, []);
      occurrences.get(clipId).push(sentence.id);
    }
  }
  const duplicateClips = new Map();
  for (const clipId of [...occurrences.keys()].sort(compareStrings)) {
    const list = occurrences.get(clipId);
    if (list.length > 1) {
      duplicateClips.set(clipId, { count: list.length, sentenceIds: new Set(list) });
    }
  }

  const sentenceReports = orderedSentences.map((sentence) =>
    evaluateSentence(
      sentence,
      assignmentsMap.get(sentence.id) ?? [],
      clipById,
      policy,
      duplicateClips,
    ),
  );

  // 잠금 클립 보존 검사
  const assignedKnownIds = new Set();
  for (const sentenceReport of sentenceReports) {
    for (const clipId of sentenceReport.clipIds) {
      if (clipById.has(clipId)) assignedKnownIds.add(clipId);
    }
  }
  for (const clip of orderedClips) {
    if (!clip.locked) continue;
    if (!assignedKnownIds.has(clip.id)) {
      const severity = policy.preferLocked ? 'error' : 'warning';
      globalIssues.push(
        makeIssue(
          'LOCKED_CLIP_NOT_PRESERVED',
          severity,
          `잠금 클립 ${clip.id}이(가) 어떤 문장에도 배정되지 않았습니다.`,
          { clipId: clip.id },
        ),
      );
    }
  }

  const sentenceIssues = sentenceReports.flatMap((report) =>
    report.reasons.map((reason) => ({ ...reason, sentenceId: reason.sentenceId ?? report.sentenceId })),
  );
  const issues = sortIssuesDeterministically([...globalIssues, ...sentenceIssues]);

  const errorCount = issues.filter((issue) => issue.severity === 'error').length;
  const warningCount = issues.filter((issue) => issue.severity === 'warning').length;
  const status = errorCount > 0 ? 'error' : warningCount > 0 ? 'warning' : 'pass';

  const summary = {
    status,
    sentenceCount: sentenceReports.length,
    clipCount: orderedClips.length,
    assignedClipCount: assignedKnownIds.size,
    unassignedClipCount: unassignedClipIds.length,
    coveredSentenceCount: sentenceReports.filter((s) => s.clips.length > 0).length,
    uncoveredSentenceCount: sentenceReports.filter((s) => s.clips.length === 0).length,
    sentencePassCount: sentenceReports.filter((s) => s.status === 'pass').length,
    sentenceWarningCount: sentenceReports.filter((s) => s.status === 'warning').length,
    sentenceErrorCount: sentenceReports.filter((s) => s.status === 'error').length,
    errorCount,
    warningCount,
    totalSentenceDurationSec: round6(
      sentenceReports.reduce((sum, s) => sum + s.durationSec, 0),
    ),
    totalAssignedDurationSec: round6(
      sentenceReports.reduce((sum, s) => sum + s.assignedDurationSec, 0),
    ),
    coverageRatio: 0,
    averageCoverageRatio: 0,
    averageTagScore: 0,
    assignmentMode,
  };

  if (summary.totalSentenceDurationSec > 0) {
    summary.coverageRatio = round6(
      summary.totalAssignedDurationSec / summary.totalSentenceDurationSec,
    );
  }
  if (sentenceReports.length > 0) {
    summary.averageCoverageRatio = round6(
      sentenceReports.reduce((sum, s) => sum + s.coverageRatio, 0) / sentenceReports.length,
    );
    summary.averageTagScore = round6(
      sentenceReports.reduce((sum, s) => sum + s.tagScore, 0) / sentenceReports.length,
    );
  }

  const reasonGroups = new Map();
  for (const issue of issues) {
    const key = `${issue.severity}|${issue.code}`;
    if (!reasonGroups.has(key)) {
      reasonGroups.set(key, {
        code: issue.code,
        reason: issue.reason,
        severity: issue.severity,
        count: 0,
      });
    }
    reasonGroups.get(key).count += 1;
  }
  const reasonSummary = [...reasonGroups.values()].sort((a, b) => {
    const sev = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sev !== 0) return sev;
    return compareStrings(a.code, b.code);
  });

  return {
    schemaVersion: SCHEMA_VERSION,
    meta: {
      inputId,
      title,
      assignmentMode,
    },
    status,
    summary,
    policy: { ...policy },
    sentences: sentenceReports,
    unassignedClipIds,
    issues,
    reasonSummary,
  };
}
