/**
 * 타임라인 전체 분석 오케스트레이터.
 * 입력: { policy, clips } 또는 clips 배열.
 * 출력: 클립별 판정, 인접 오디오 경계, 정렬 제안, 요약, 마크다운.
 */

import { normalizePolicy } from './policy.mjs';
import { analyzeClipGeometry, hasValidTimes } from './classify.mjs';
import { buildClipSuggestion } from './suggest.mjs';
import { analyzeAdjacency } from './adjacency.mjs';
import {
  OK_CODE_BY_CLASSIFICATION,
  messageForCode,
  severityForCode,
  CLASSIFICATION_LABELS,
} from './messages.mjs';
import { renderMarkdown } from './markdown.mjs';

function makeIssue(code, clipId, track, details = {}) {
  return {
    severity: severityForCode(code),
    code,
    message: messageForCode(code),
    clipId,
    track,
    source: 'clip',
    details,
  };
}

function pickStatus(issues) {
  if (issues.some((issue) => issue.severity === 'error')) return 'error';
  if (issues.some((issue) => issue.severity === 'warning')) return 'warning';
  return 'pass';
}

function pickResultCode(issues, classification) {
  const error = issues.find((issue) => issue.severity === 'error');
  if (error) return error.code;
  const warning = issues.find((issue) => issue.severity === 'warning');
  if (warning) return warning.code;
  return OK_CODE_BY_CLASSIFICATION[classification] ?? 'OK_SYNC';
}

function finalizeClipStatus(clipResult) {
  clipResult.status = pickStatus(clipResult.issues);
  clipResult.resultCode = pickResultCode(clipResult.issues, clipResult.classification);
  clipResult.resultMessage = messageForCode(clipResult.resultCode);
  return clipResult;
}

/**
 * @param {object|object[]} input
 */
export function analyzeTimeline(input) {
  let rawClips;
  let rawPolicy;
  if (Array.isArray(input)) {
    rawClips = input;
    rawPolicy = undefined;
  } else if (input && typeof input === 'object') {
    rawClips = input.clips ?? [];
    rawPolicy = input.policy;
  } else {
    throw new TypeError('입력은 클립 배열 또는 { policy, clips } 객체여야 합니다.');
  }

  if (!Array.isArray(rawClips)) {
    throw new TypeError('clips는 배열이어야 합니다.');
  }

  const policy = normalizePolicy(rawPolicy);
  const prepared = [];
  const clipResults = [];

  rawClips.forEach((rawClip, index) => {
    const safeClip = rawClip && typeof rawClip === 'object' ? rawClip : {};
    const id = safeClip.id !== undefined && safeClip.id !== null
      ? String(safeClip.id)
      : `clip-${index + 1}`;
    const track = safeClip.track !== undefined && safeClip.track !== null
      ? String(safeClip.track)
      : 'V1';
    const locked = Boolean(safeClip.locked);

    const clip = {
      id,
      track,
      locked,
      videoStartMs: safeClip.videoStartMs,
      videoEndMs: safeClip.videoEndMs,
      audioStartMs: safeClip.audioStartMs,
      audioEndMs: safeClip.audioEndMs,
    };
    prepared.push(clip);

    const geometry = analyzeClipGeometry(clip);
    const suggestion = buildClipSuggestion(clip, geometry, policy);
    const issues = [];

    if (!geometry.valid) {
      const missingFields = ['videoStartMs', 'videoEndMs', 'audioStartMs', 'audioEndMs']
        .filter((key) => typeof clip[key] !== 'number' || !Number.isFinite(clip[key]));
      issues.push(makeIssue('ERR_INVALID_CLIP', id, track, { missingFields }));
    } else {
      const { videoDurationMs, audioDurationMs, leadMs, tailMs } = geometry;

      if (videoDurationMs < 0) {
        issues.push(makeIssue('ERR_NEGATIVE_VIDEO_LENGTH', id, track, {
          videoStartMs: clip.videoStartMs,
          videoEndMs: clip.videoEndMs,
          videoDurationMs,
        }));
      }
      if (audioDurationMs < 0) {
        issues.push(makeIssue('ERR_NEGATIVE_AUDIO_LENGTH', id, track, {
          audioStartMs: clip.audioStartMs,
          audioEndMs: clip.audioEndMs,
          audioDurationMs,
        }));
      }

      if (videoDurationMs >= 0 && audioDurationMs >= 0) {
        if (leadMs > policy.maxOffsetMs) {
          issues.push(makeIssue('WARN_OFFSET_EXCEEDED', id, track, {
            side: 'lead',
            offsetMs: leadMs,
            maxOffsetMs: policy.maxOffsetMs,
            classification: geometry.classification,
          }));
        }
        if (tailMs > policy.maxOffsetMs) {
          issues.push(makeIssue('WARN_OFFSET_EXCEEDED', id, track, {
            side: 'tail',
            offsetMs: tailMs,
            maxOffsetMs: policy.maxOffsetMs,
            classification: geometry.classification,
          }));
        }

        const headUncoveredMs = Math.max(0, clip.audioStartMs - clip.videoStartMs);
        const tailUncoveredMs = Math.max(0, clip.videoEndMs - clip.audioEndMs);
        if (headUncoveredMs > 0 || tailUncoveredMs > 0) {
          issues.push(makeIssue('WARN_RANGE_MISMATCH', id, track, {
            headUncoveredMs,
            tailUncoveredMs,
            classification: geometry.classification,
          }));
        }
      }

      if (videoDurationMs >= 0 && videoDurationMs < policy.minClipLengthMs) {
        issues.push(makeIssue('WARN_CLIP_TOO_SHORT', id, track, {
          field: 'video',
          durationMs: videoDurationMs,
          minClipLengthMs: policy.minClipLengthMs,
        }));
      }
      if (audioDurationMs >= 0 && audioDurationMs < policy.minClipLengthMs) {
        issues.push(makeIssue('WARN_CLIP_TOO_SHORT', id, track, {
          field: 'audio',
          durationMs: audioDurationMs,
          minClipLengthMs: policy.minClipLengthMs,
        }));
      }
    }

    if (suggestion.required && suggestion.blocked) {
      issues.push(makeIssue('WARN_LOCKED_ALIGNMENT_BLOCKED', id, track, {
        source: 'clip',
        candidate: suggestion.candidate,
        before: suggestion.before,
      }));
    }
    if (suggestion.minLengthViolation) {
      issues.push(makeIssue('WARN_SUGGESTION_MIN_LENGTH_VIOLATION', id, track, {
        source: 'clip',
        resultingAudioDurationMs: suggestion.resultingAudioDurationMs,
        minClipLengthMs: policy.minClipLengthMs,
        candidate: suggestion.candidate,
      }));
    }

    const clipResult = {
      id,
      track,
      locked,
      videoStartMs: clip.videoStartMs,
      videoEndMs: clip.videoEndMs,
      audioStartMs: clip.audioStartMs,
      audioEndMs: clip.audioEndMs,
      videoDurationMs: geometry.videoDurationMs,
      audioDurationMs: geometry.audioDurationMs,
      startOffsetMs: geometry.startOffsetMs,
      endOffsetMs: geometry.endOffsetMs,
      leadMs: geometry.leadMs,
      tailMs: geometry.tailMs,
      maxObservedOffsetMs: geometry.maxObservedOffsetMs,
      classification: geometry.classification,
      classificationLabel: geometry.classificationLabel,
      issues,
      status: 'pass',
      resultCode: null,
      resultMessage: null,
      suggestion,
    };
    clipResults.push(clipResult);
  });

  const adjacency = analyzeAdjacency(prepared, policy);

  const clipById = new Map(clipResults.map((clip) => [clip.id, clip]));
  for (const record of adjacency) {
    for (const issue of record.issues) {
      const target = clipById.get(issue.clipId) ?? clipById.get(record.nextClipId);
      if (target) target.issues.push(issue);
    }
  }

  for (const clipResult of clipResults) {
    finalizeClipStatus(clipResult);
  }

  const globalIssues = [];
  if (clipResults.length === 0) {
    globalIssues.push({
      severity: severityForCode('INFO_EMPTY_TIMELINE'),
      code: 'INFO_EMPTY_TIMELINE',
      message: messageForCode('INFO_EMPTY_TIMELINE'),
      clipId: null,
      track: null,
      source: 'timeline',
      details: {},
    });
  }

  const allIssues = [...clipResults.flatMap((clip) => clip.issues), ...globalIssues];
  const countCode = (code) => allIssues.filter((issue) => issue.code === code).length;
  const countClassification = (classification) =>
    clipResults.filter((clip) => clip.classification === classification).length;

  const errorCount = allIssues.filter((issue) => issue.severity === 'error').length;
  const warningCount = allIssues.filter((issue) => issue.severity === 'warning').length;
  const passCount = clipResults.filter((clip) => clip.status === 'pass').length;
  const warningClipCount = clipResults.filter((clip) => clip.status === 'warning').length;
  const errorClipCount = clipResults.filter((clip) => clip.status === 'error').length;

  const status = errorCount > 0 ? 'error' : warningCount > 0 ? 'warning' : 'pass';

  const summary = {
    status,
    ok: status === 'pass',
    clipCount: clipResults.length,
    passCount,
    warningClipCount,
    errorClipCount,
    errorCount,
    warningCount,
    jCutCount: countClassification('j_cut'),
    lCutCount: countClassification('l_cut'),
    syncCount: countClassification('sync'),
    complexCutCount: countClassification('j_l_cut'),
    mismatchCount: countClassification('mismatch'),
    invalidCount: countClassification('invalid'),
    offsetExceededCount: countCode('WARN_OFFSET_EXCEEDED'),
    rangeMismatchCount: countCode('WARN_RANGE_MISMATCH'),
    clipTooShortCount: countCode('WARN_CLIP_TOO_SHORT'),
    overlapCount: countCode('WARN_AUDIO_OVERLAP'),
    gapCount: countCode('WARN_AUDIO_GAP'),
    lockedBlockedCount: countCode('WARN_LOCKED_ALIGNMENT_BLOCKED'),
    minLengthViolationCount: countCode('WARN_SUGGESTION_MIN_LENGTH_VIOLATION'),
    negativeLengthCount:
      countCode('ERR_NEGATIVE_VIDEO_LENGTH') + countCode('ERR_NEGATIVE_AUDIO_LENGTH'),
    invalidClipCount: countCode('ERR_INVALID_CLIP'),
    adjacencyCount: adjacency.length,
  };

  const result = {
    status,
    ok: summary.ok,
    policy,
    summary,
    clips: clipResults,
    adjacency,
    globalIssues,
    issues: allIssues,
  };

  result.markdown = renderMarkdown(result);
  return result;
}

export { CLASSIFICATION_LABELS, hasValidTimes };
