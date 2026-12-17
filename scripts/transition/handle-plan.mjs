// 트랜지션 핸들·겹침 계획 검사기 핵심 모듈

import { TIME_EPSILON, roundTo, summarizeFrameAlignment } from './handle-frame.mjs';
import {
  ALIGNMENTS,
  TRANSITION_TYPES,
  consumptionForAlignment,
  suggestMaxDuration,
  transitionInterval,
} from './handle-handles.mjs';

export const PLAN_VERSION = '1.0';

export const DEFAULT_POLICY = Object.freeze({
  minHandleMargin: 0.05,
  maxTransitionDuration: 2,
  fps: 30,
});

export const ISSUE_CODES = Object.freeze({
  // errors
  INVALID_CLIP: 'INVALID_CLIP',
  INVALID_TYPE: 'INVALID_TYPE',
  INVALID_ALIGNMENT: 'INVALID_ALIGNMENT',
  INVALID_DURATION: 'INVALID_DURATION',
  INVALID_CUT_DURATION: 'INVALID_CUT_DURATION',
  INVALID_AUDIO_CROSSFADE: 'INVALID_AUDIO_CROSSFADE',
  BOUNDARY_OUT_OF_RANGE: 'BOUNDARY_OUT_OF_RANGE',
  DUPLICATE_BOUNDARY: 'DUPLICATE_BOUNDARY',
  TRANSITION_EXCEEDS_CLIP: 'TRANSITION_EXCEEDS_CLIP',
  EXCEEDS_MAX_DURATION: 'EXCEEDS_MAX_DURATION',
  HANDLE_SHORTAGE: 'HANDLE_SHORTAGE',
  TRANSITION_OVERLAP: 'TRANSITION_OVERLAP',
  AUDIO_VIDEO_LENGTH_MISMATCH: 'AUDIO_VIDEO_LENGTH_MISMATCH',
  // warnings
  HANDLE_MARGIN_LOW: 'HANDLE_MARGIN_LOW',
  FRAME_MISALIGNMENT: 'FRAME_MISALIGNMENT',
  CLIP_TIMELINE_MISMATCH: 'CLIP_TIMELINE_MISMATCH',
});

const EPS = TIME_EPSILON;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function issue(severity, code, message, extra = {}) {
  return { severity, code, message, ...extra };
}

export function normalizePolicy(policy) {
  if (policy !== undefined && !isObject(policy)) {
    throw new TypeError('policy는 객체여야 합니다.');
  }
  const merged = { ...DEFAULT_POLICY, ...(policy ?? {}) };
  const { minHandleMargin, maxTransitionDuration, fps } = merged;
  if (!Number.isFinite(fps) || fps <= 0) {
    throw new RangeError('policy.fps는 0보다 큰 유한수여야 합니다.');
  }
  if (!Number.isFinite(minHandleMargin) || minHandleMargin < 0) {
    throw new RangeError('policy.minHandleMargin은 0 이상의 유한수여야 합니다.');
  }
  if (!Number.isFinite(maxTransitionDuration) || maxTransitionDuration <= 0) {
    throw new RangeError('policy.maxTransitionDuration은 0보다 큰 유한수여야 합니다.');
  }
  return { minHandleMargin, maxTransitionDuration, fps };
}

function normalizeClip(raw, index, issues) {
  const fields = [];
  const id = isObject(raw) && typeof raw.id === 'string' && raw.id.trim() !== ''
    ? raw.id
    : `clip-${index + 1}`;

  if (!isObject(raw)) {
    fields.push('clip');
    issues.push(issue('error', ISSUE_CODES.INVALID_CLIP,
      `클립 #${index}이(가) 객체가 아닙니다.`, { clipIndex: index, fields }));
    return { index, id, start: 0, duration: 0, handleBefore: 0, handleAfter: 0 };
  }

  const read = (key, predicate) => {
    const value = raw[key];
    if (!Number.isFinite(value) || !predicate(value)) {
      fields.push(key);
      return 0;
    }
    return value;
  };

  const start = read('start', (v) => v >= 0);
  const duration = read('duration', (v) => v > 0);
  const handleBefore = read('handleBefore', (v) => v >= 0);
  const handleAfter = read('handleAfter', (v) => v >= 0);

  if (fields.length > 0) {
    issues.push(issue('error', ISSUE_CODES.INVALID_CLIP,
      `클립 #${index}의 필드가 유효하지 않습니다: ${fields.join(', ')}`,
      { clipIndex: index, fields }));
  }

  return { index, id, start, duration, handleBefore, handleAfter };
}

export function planTransitions(input) {
  if (!isObject(input)) {
    throw new TypeError('입력은 { clips, transitions, policy? } 객체여야 합니다.');
  }
  if (!Array.isArray(input.clips)) {
    throw new TypeError('입력.clips는 배열이어야 합니다.');
  }
  if (!Array.isArray(input.transitions)) {
    throw new TypeError('입력.transitions는 배열이어야 합니다.');
  }

  const policy = normalizePolicy(input.policy);
  const issues = [];

  // 1) 클립 정규화 및 기본 검증
  const clips = input.clips.map((raw, index) => normalizeClip(raw, index, issues));

  // 2) 클립 타임라인 연속성 경고
  for (let i = 1; i < clips.length; i += 1) {
    const expectedStart = clips[i - 1].start + clips[i - 1].duration;
    const actualStart = clips[i].start;
    const difference = actualStart - expectedStart;
    if (Math.abs(difference) > EPS) {
      issues.push(issue('warning', ISSUE_CODES.CLIP_TIMELINE_MISMATCH,
        `클립 #${i}의 시작(${roundTo(actualStart)}s)이 이전 클립 끝(${roundTo(expectedStart)}s)과 맞지 않습니다.`,
        {
          clipIndex: i,
          expectedStart: roundTo(expectedStart),
          actualStart: roundTo(actualStart),
          difference: roundTo(difference),
        }));
    }
  }

  // 3) 클립별 핸들 사용량 누적기
  const usage = clips.map(() => ({ headConsumed: 0, tailConsumed: 0 }));
  const seenBoundaries = new Set();

  // 4) 트랜지션별 계산 및 검증
  const transitions = input.transitions.map((rawTransition, index) => {
    const raw = isObject(rawTransition) ? rawTransition : {};
    const tIssues = [];

    const boundary = raw.boundary;
    const boundaryValid = Number.isInteger(boundary)
      && boundary >= 0
      && boundary < clips.length - 1;

    if (!boundaryValid) {
      const validRange = clips.length >= 2 ? [0, clips.length - 2] : [];
      tIssues.push(issue('error', ISSUE_CODES.BOUNDARY_OUT_OF_RANGE,
        `트랜지션 #${index}의 경계 인덱스(${String(boundary)})가 범위를 벗어났습니다.`,
        { transitionIndex: index, boundary: boundary ?? null, clipCount: clips.length, validRange }));
    } else if (seenBoundaries.has(boundary)) {
      tIssues.push(issue('error', ISSUE_CODES.DUPLICATE_BOUNDARY,
        `경계 ${boundary}에 트랜지션이 중복 지정되었습니다.`,
        { transitionIndex: index, boundary }));
    } else {
      seenBoundaries.add(boundary);
    }

    // 종류
    const rawType = raw.type === undefined || raw.type === null ? 'dissolve' : raw.type;
    const typeValid = typeof rawType === 'string' && TRANSITION_TYPES.includes(rawType);
    if (!typeValid) {
      tIssues.push(issue('error', ISSUE_CODES.INVALID_TYPE,
        `트랜지션 #${index}의 종류(${String(rawType)})가 유효하지 않습니다.`,
        { transitionIndex: index, type: rawType ?? null, allowed: [...TRANSITION_TYPES] }));
    }
    const type = typeValid ? rawType : 'dissolve';
    const outputType = typeValid ? rawType : String(rawType);

    // 정렬
    const rawAlignment = raw.alignment === undefined || raw.alignment === null
      ? 'center'
      : raw.alignment;
    const alignmentValid = typeof rawAlignment === 'string' && ALIGNMENTS.includes(rawAlignment);
    if (!alignmentValid) {
      tIssues.push(issue('error', ISSUE_CODES.INVALID_ALIGNMENT,
        `트랜지션 #${index}의 정렬(${String(rawAlignment)})이 유효하지 않습니다.`,
        { transitionIndex: index, alignment: rawAlignment ?? null, allowed: [...ALIGNMENTS] }));
    }
    const alignment = alignmentValid ? rawAlignment : 'center';
    const outputAlignment = alignmentValid ? rawAlignment : String(rawAlignment);

    // 길이
    const rawDuration = raw.duration === undefined || raw.duration === null ? 0 : raw.duration;
    const durationFinite = Number.isFinite(rawDuration);
    const duration = durationFinite ? rawDuration : 0;
    if (!durationFinite) {
      tIssues.push(issue('error', ISSUE_CODES.INVALID_DURATION,
        `트랜지션 #${index}의 길이(${String(rawDuration)})가 유한수가 아닙니다.`,
        { transitionIndex: index, boundary: boundaryValid ? boundary : null, duration: String(rawDuration) }));
    } else if (type === 'cut') {
      if (duration < -EPS) {
        tIssues.push(issue('error', ISSUE_CODES.INVALID_DURATION,
          `컷 트랜지션 #${index}의 길이가 음수(${roundTo(duration)}s)입니다.`,
          { transitionIndex: index, boundary: boundaryValid ? boundary : null, duration: roundTo(duration) }));
      } else if (duration > EPS) {
        tIssues.push(issue('error', ISSUE_CODES.INVALID_CUT_DURATION,
          `컷 트랜지션 #${index}의 길이는 0이어야 합니다(현재 ${roundTo(duration)}s).`,
          { transitionIndex: index, boundary: boundaryValid ? boundary : null, duration: roundTo(duration) }));
      }
    } else if (duration <= 0) {
      tIssues.push(issue('error', ISSUE_CODES.INVALID_DURATION,
        `트랜지션 #${index}의 길이는 0보다 커야 합니다(현재 ${roundTo(duration)}s).`,
        { transitionIndex: index, boundary: boundaryValid ? boundary : null, duration: roundTo(duration) }));
    }

    if (type !== 'cut' && durationFinite && duration > policy.maxTransitionDuration + EPS) {
      tIssues.push(issue('error', ISSUE_CODES.EXCEEDS_MAX_DURATION,
        `트랜지션 #${index}의 길이(${roundTo(duration)}s)가 정책 최대치(${policy.maxTransitionDuration}s)를 넘습니다.`,
        {
          transitionIndex: index,
          boundary: boundaryValid ? boundary : null,
          duration: roundTo(duration),
          maxTransitionDuration: policy.maxTransitionDuration,
        }));
    }

    const positiveDuration = durationFinite ? Math.max(0, duration) : 0;

    // 오디오 크로스페이드
    let audioCrossfade;
    if (raw.audioCrossfade === undefined || raw.audioCrossfade === null) {
      // 생략 시 비디오 길이와 동일하게 맞춘다(컷은 길이 0이므로 0).
      audioCrossfade = duration;
    } else if (!Number.isFinite(raw.audioCrossfade)) {
      audioCrossfade = 0;
      tIssues.push(issue('error', ISSUE_CODES.INVALID_AUDIO_CROSSFADE,
        `트랜지션 #${index}의 오디오 크로스페이드 길이가 유한수가 아닙니다.`,
        { transitionIndex: index, boundary: boundaryValid ? boundary : null, audioCrossfade: String(raw.audioCrossfade) }));
    } else {
      audioCrossfade = raw.audioCrossfade;
      if (audioCrossfade < -EPS) {
        tIssues.push(issue('error', ISSUE_CODES.INVALID_AUDIO_CROSSFADE,
          `트랜지션 #${index}의 오디오 크로스페이드 길이가 음수(${roundTo(audioCrossfade)}s)입니다.`,
          { transitionIndex: index, boundary: boundaryValid ? boundary : null, audioCrossfade: roundTo(audioCrossfade) }));
      }
      if (durationFinite && Math.abs(audioCrossfade - duration) > EPS) {
        tIssues.push(issue('error', ISSUE_CODES.AUDIO_VIDEO_LENGTH_MISMATCH,
          `트랜지션 #${index}의 비디오 길이(${roundTo(duration)}s)와 오디오 크로스페이드(${roundTo(audioCrossfade)}s)가 다릅니다.`,
          {
            transitionIndex: index,
            boundary: boundaryValid ? boundary : null,
            duration: roundTo(duration),
            audioCrossfade: roundTo(audioCrossfade),
            difference: roundTo(audioCrossfade - duration),
          }));
      }
    }

    let interval = null;
    let effectiveCut = null;
    let consumes = null;
    let frameAlignment = null;
    let suggestedMaxDuration = null;

    if (boundaryValid) {
      const leftClip = clips[boundary];
      const rightClip = clips[boundary + 1];
      const consumed = consumptionForAlignment(alignment, positiveDuration);

      if (type !== 'cut') {
        const sides = [];
        if (positiveDuration > leftClip.duration + EPS) sides.push('left');
        if (positiveDuration > rightClip.duration + EPS) sides.push('right');
        if (sides.length > 0) {
          tIssues.push(issue('error', ISSUE_CODES.TRANSITION_EXCEEDS_CLIP,
            `트랜지션 #${index}의 길이(${roundTo(positiveDuration)}s)가 인접 클립 길이를 넘습니다.`,
            {
              transitionIndex: index,
              boundary,
              duration: roundTo(positiveDuration),
              leftClipIndex: boundary,
              rightClipIndex: boundary + 1,
              leftClipDuration: roundTo(leftClip.duration),
              rightClipDuration: roundTo(rightClip.duration),
              sides,
            }));
        }
      }

      const boundaryTime = leftClip.start + leftClip.duration;
      const rawInterval = transitionInterval(boundaryTime, alignment, positiveDuration);
      interval = { start: roundTo(rawInterval.start), end: roundTo(rawInterval.end) };
      effectiveCut = roundTo((rawInterval.start + rawInterval.end) / 2);

      frameAlignment = summarizeFrameAlignment({
        start: rawInterval.start,
        end: rawInterval.end,
        duration: positiveDuration,
        fps: policy.fps,
      });
      if (!frameAlignment.aligned) {
        tIssues.push(issue('warning', ISSUE_CODES.FRAME_MISALIGNMENT,
          `트랜지션 #${index}이(가) ${policy.fps}fps 프레임 경계와 정확히 맞지 않습니다(최대 오차 ${frameAlignment.maxAbsOffset}s).`,
          {
            transitionIndex: index,
            boundary,
            fps: policy.fps,
            startOffset: frameAlignment.startOffset,
            endOffset: frameAlignment.endOffset,
            durationOffset: frameAlignment.durationOffset,
            maxAbsOffset: frameAlignment.maxAbsOffset,
          }));
      }

      if (type !== 'cut') {
        suggestedMaxDuration = suggestMaxDuration({
          leftClip,
          rightClip,
          alignment,
          policy,
        });
      }

      const checkHandleSide = (side, clipIndex, available, needed, label) => {
        if (needed <= EPS) return;
        const remaining = available - needed;
        if (needed > available + EPS) {
          const shortfall = needed - available;
          tIssues.push(issue('error', ISSUE_CODES.HANDLE_SHORTAGE,
            `클립 #${clipIndex}의 ${label} 핸들이 부족합니다: 필요 ${roundTo(needed)}s, 가용 ${roundTo(available)}s, 부족 ${roundTo(shortfall)}s.`,
            {
              transitionIndex: index,
              boundary,
              clipIndex,
              side,
              needed: roundTo(needed),
              available: roundTo(available),
              shortfall: roundTo(shortfall),
              requiredWithMargin: roundTo(needed + policy.minHandleMargin),
              minHandleMargin: policy.minHandleMargin,
              suggestedMaxDuration,
            }));
        } else if (remaining < policy.minHandleMargin - EPS) {
          tIssues.push(issue('warning', ISSUE_CODES.HANDLE_MARGIN_LOW,
            `클립 #${clipIndex}의 ${label} 핸들 잔여(${roundTo(remaining)}s)가 최소 여유(${policy.minHandleMargin}s)보다 작습니다.`,
            {
              transitionIndex: index,
              boundary,
              clipIndex,
              side,
              consumed: roundTo(needed),
              available: roundTo(available),
              remaining: roundTo(remaining),
              requiredMargin: policy.minHandleMargin,
              suggestedMaxDuration,
            }));
        }
      };

      checkHandleSide('after', boundary, leftClip.handleAfter, consumed.left, '뒤(after)');
      checkHandleSide('before', boundary + 1, rightClip.handleBefore, consumed.right, '앞(before)');

      usage[boundary].tailConsumed += consumed.left;
      usage[boundary + 1].headConsumed += consumed.right;

      consumes = {
        left: { clipIndex: boundary, handle: 'handleAfter', amount: roundTo(consumed.left) },
        right: { clipIndex: boundary + 1, handle: 'handleBefore', amount: roundTo(consumed.right) },
      };
    }

    const transition = {
      index,
      boundary: boundaryValid ? boundary : (boundary ?? null),
      type: outputType,
      alignment: outputAlignment,
      duration: roundTo(duration),
      audioCrossfade: roundTo(audioCrossfade),
      interval,
      effectiveCut,
      consumes,
      frameAlignment,
      suggestedMaxDuration,
      issues: tIssues,
      valid: tIssues.every((item) => item.severity !== 'error'),
    };

    issues.push(...tIssues);
    return transition;
  });

  // 5) 인접 경계 트랜지션 겹침 검사
  const byBoundary = new Map();
  for (const transition of transitions) {
    if (!transition.interval || !Number.isInteger(transition.boundary)) continue;
    if (!byBoundary.has(transition.boundary)) byBoundary.set(transition.boundary, []);
    byBoundary.get(transition.boundary).push(transition);
  }
  const boundaries = [...byBoundary.keys()].sort((a, b) => a - b);
  for (const boundary of boundaries) {
    const rightGroup = byBoundary.get(boundary + 1);
    if (!rightGroup) continue;
    for (const leftTransition of byBoundary.get(boundary)) {
      for (const rightTransition of rightGroup) {
        if (leftTransition.interval.end > rightTransition.interval.start + EPS) {
          const overlapSeconds = roundTo(leftTransition.interval.end - rightTransition.interval.start);
          const overlapIssue = issue('error', ISSUE_CODES.TRANSITION_OVERLAP,
            `경계 ${boundary}와 ${boundary + 1}의 트랜지션이 클립 #${boundary + 1}에서 ${overlapSeconds}s 겹칩니다.`,
            {
              boundary: boundary + 1,
              clipIndex: boundary + 1,
              leftBoundary: boundary,
              rightBoundary: boundary + 1,
              leftTransitionIndex: leftTransition.index,
              rightTransitionIndex: rightTransition.index,
              overlapSeconds,
            });
          issues.push(overlapIssue);
          leftTransition.issues.push(overlapIssue);
          rightTransition.issues.push(overlapIssue);
          leftTransition.valid = false;
          rightTransition.valid = false;
        }
      }
    }
  }

  // 6) 클립별 핸들 사용량 요약
  const clipUsage = clips.map((clip, index) => {
    const headConsumed = roundTo(usage[index].headConsumed);
    const tailConsumed = roundTo(usage[index].tailConsumed);
    const headRemaining = roundTo(clip.handleBefore - headConsumed);
    const tailRemaining = roundTo(clip.handleAfter - tailConsumed);
    const hasHead = headConsumed > EPS;
    const hasTail = tailConsumed > EPS;
    return {
      index,
      id: clip.id,
      start: roundTo(clip.start),
      duration: roundTo(clip.duration),
      end: roundTo(clip.start + clip.duration),
      handleBefore: roundTo(clip.handleBefore),
      handleAfter: roundTo(clip.handleAfter),
      headConsumed,
      tailConsumed,
      headRemaining,
      tailRemaining,
      headMarginOk: !hasHead || headRemaining >= policy.minHandleMargin - EPS,
      tailMarginOk: !hasTail || tailRemaining >= policy.minHandleMargin - EPS,
    };
  });

  // 7) 요약 집계
  const errorsByCode = {};
  const warningsByCode = {};
  let errorCount = 0;
  let warningCount = 0;
  for (const item of issues) {
    if (item.severity === 'error') {
      errorCount += 1;
      errorsByCode[item.code] = (errorsByCode[item.code] ?? 0) + 1;
    } else {
      warningCount += 1;
      warningsByCode[item.code] = (warningsByCode[item.code] ?? 0) + 1;
    }
  }

  return {
    version: PLAN_VERSION,
    policy: { ...policy },
    clips: clips.map((clip) => ({
      index: clip.index,
      id: clip.id,
      start: roundTo(clip.start),
      duration: roundTo(clip.duration),
      end: roundTo(clip.start + clip.duration),
      handleBefore: roundTo(clip.handleBefore),
      handleAfter: roundTo(clip.handleAfter),
    })),
    transitions,
    clipUsage,
    issues,
    summary: {
      ok: errorCount === 0,
      errorCount,
      warningCount,
      issueCount: issues.length,
      clipCount: clips.length,
      transitionCount: transitions.length,
      errorsByCode,
      warningsByCode,
    },
  };
}
