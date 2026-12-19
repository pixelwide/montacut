/**
 * 화자분리·타임스탬프 정합 규칙 모음.
 * 모든 함수는 순수 함수이며 입력을 변경하지 않는다.
 */

export const SEVERITY = Object.freeze({
  ERROR: 'error',
  WARNING: 'warning',
});

export const REASON_CODES = Object.freeze({
  SEGMENT_TIME_INVERTED: {
    severity: SEVERITY.ERROR,
    label: '세그먼트 시간 역전',
  },
  SEGMENT_NONPOSITIVE_DURATION: {
    severity: SEVERITY.ERROR,
    label: '세그먼트 길이 0 이하',
  },
  SEGMENT_OUT_OF_TIMELINE: {
    severity: SEVERITY.ERROR,
    label: '타임라인 범위 초과',
  },
  SEGMENT_TOO_SHORT: {
    severity: SEVERITY.WARNING,
    label: '최소 세그먼트 길이 미만',
  },
  EMPTY_TEXT: {
    severity: SEVERITY.ERROR,
    label: '빈 텍스트',
  },
  DUPLICATE_SEGMENT_ID: {
    severity: SEVERITY.ERROR,
    label: '세그먼트 ID 중복',
  },
  SAME_SPEAKER_OVERLAP: {
    severity: SEVERITY.ERROR,
    label: '같은 화자 세그먼트 겹침',
  },
  SIMULTANEOUS_SPEECH: {
    severity: SEVERITY.WARNING,
    label: '다른 화자 동시 발화',
  },
  WORD_TIMESTAMP_OUT_OF_RANGE: {
    severity: SEVERITY.ERROR,
    label: '단어 타임스탬프 세그먼트 범위 초과',
  },
  WORD_TIMESTAMP_REVERSED: {
    severity: SEVERITY.ERROR,
    label: '단어 타임스탬프 역순',
  },
  SEGMENT_CROSSES_CUT_BOUNDARY: {
    severity: SEVERITY.WARNING,
    label: '컷 경계 걸침',
  },
  RAPID_SPEAKER_TRANSITION: {
    severity: SEVERITY.WARNING,
    label: '화자 전환 급증 구간',
  },
  LOW_CONFIDENCE_REVIEW: {
    severity: SEVERITY.WARNING,
    label: '저신뢰 단어 비율 높음',
  },
  TOO_MANY_SPEAKERS: {
    severity: SEVERITY.WARNING,
    label: '최대 화자 수 초과',
  },
});

export function makeIssue(code, message, details = undefined) {
  const meta = REASON_CODES[code];
  if (!meta) {
    throw new Error(`알 수 없는 사유 코드: ${code}`);
  }
  const issue = {
    code,
    severity: meta.severity,
    label: meta.label,
    message,
  };
  if (details !== undefined) {
    issue.details = details;
  }
  return issue;
}

export function segmentDuration(segment) {
  return segment.endMs - segment.startMs;
}

/**
 * 세그먼트 기본 시간·텍스트·컷 경계 검사.
 */
export function checkSegmentBasics(segment, timeline, policy) {
  const issues = [];
  const duration = segmentDuration(segment);

  if (segment.endMs < segment.startMs) {
    issues.push(
      makeIssue(
        'SEGMENT_TIME_INVERTED',
        `종료 시간(${segment.endMs}ms)이 시작 시간(${segment.startMs}ms)보다 빠릅니다.`,
        { startMs: segment.startMs, endMs: segment.endMs },
      ),
    );
  } else if (duration === 0) {
    issues.push(
      makeIssue(
        'SEGMENT_NONPOSITIVE_DURATION',
        `세그먼트 길이가 ${duration}ms 입니다.`,
        { startMs: segment.startMs, endMs: segment.endMs, durationMs: duration },
      ),
    );
  }

  const segmentMinMs = Math.min(segment.startMs, segment.endMs);
  const segmentMaxMs = Math.max(segment.startMs, segment.endMs);
  if (segmentMinMs < 0 || segmentMaxMs > timeline.durationMs) {
    issues.push(
      makeIssue(
        'SEGMENT_OUT_OF_TIMELINE',
        `세그먼트(${segment.startMs}~${segment.endMs}ms)가 타임라인(0~${timeline.durationMs}ms) 범위를 벗어납니다.`,
        {
          startMs: segment.startMs,
          endMs: segment.endMs,
          timelineDurationMs: timeline.durationMs,
        },
      ),
    );
  }

  if (typeof segment.text !== 'string' || segment.text.trim() === '') {
    issues.push(
      makeIssue('EMPTY_TEXT', '세그먼트 텍스트가 비어 있거나 공백만 있습니다.'),
    );
  }

  if (duration > 0 && duration < policy.minSegmentMs) {
    issues.push(
      makeIssue(
        'SEGMENT_TOO_SHORT',
        `세그먼트 길이 ${duration}ms 가 최소 기준 ${policy.minSegmentMs}ms 보다 짧습니다.`,
        { durationMs: duration, minSegmentMs: policy.minSegmentMs },
      ),
    );
  }

  if (duration > 0) {
    const tol = policy.cutBoundaryToleranceMs;
    const crossed = timeline.cutBoundariesMs.filter(
      (boundary) =>
        boundary - segment.startMs > tol && segment.endMs - boundary > tol,
    );
    if (crossed.length > 0) {
      issues.push(
        makeIssue(
          'SEGMENT_CROSSES_CUT_BOUNDARY',
          `세그먼트가 컷 경계 ${crossed.join(', ')}ms 를 걸칩니다.`,
          { boundariesMs: crossed, toleranceMs: tol },
        ),
      );
    }
  }

  return issues;
}

/**
 * 단어 타임스탬프·신뢰도 검사.
 * @returns {{ issues: object[], metrics: object }}
 */
export function checkWords(segment, policy) {
  const issues = [];
  const words = segment.words;
  let lowConfidenceWordCount = 0;
  const lowConfidenceWordIndices = [];
  let previousStartMs = null;

  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];

    const wordMinMs = Math.min(word.startMs, word.endMs);
    const wordMaxMs = Math.max(word.startMs, word.endMs);
    if (wordMinMs < segment.startMs || wordMaxMs > segment.endMs) {
      issues.push(
        makeIssue(
          'WORD_TIMESTAMP_OUT_OF_RANGE',
          `단어 ${index + 1}(${word.startMs}~${word.endMs}ms)이 세그먼트 범위(${segment.startMs}~${segment.endMs}ms)를 벗어납니다.`,
          {
            wordIndex: index,
            wordStartMs: word.startMs,
            wordEndMs: word.endMs,
            segmentStartMs: segment.startMs,
            segmentEndMs: segment.endMs,
          },
        ),
      );
    }

    const selfReversed = word.endMs < word.startMs;
    const orderReversed = previousStartMs !== null && word.startMs < previousStartMs;
    if (selfReversed || orderReversed) {
      const reason = selfReversed
        ? `단어 ${index + 1}의 종료 시간(${word.endMs}ms)이 시작 시간(${word.startMs}ms)보다 빠릅니다.`
        : `단어 ${index + 1}의 시작 시간(${word.startMs}ms)이 이전 단어 시작 시간(${previousStartMs}ms)보다 빠릅니다.`;
      issues.push(
        makeIssue('WORD_TIMESTAMP_REVERSED', reason, {
          wordIndex: index,
          wordStartMs: word.startMs,
          wordEndMs: word.endMs,
          previousWordStartMs: previousStartMs,
        }),
      );
    }

    previousStartMs = word.startMs;

    if (word.confidence < policy.lowConfidenceThreshold) {
      lowConfidenceWordCount += 1;
      lowConfidenceWordIndices.push(index);
    }
  }

  const wordCount = words.length;
  const lowConfidenceRatio =
    wordCount === 0 ? 0 : lowConfidenceWordCount / wordCount;

  if (
    wordCount > 0 &&
    lowConfidenceRatio >= policy.lowConfidenceRatioThreshold
  ) {
    issues.push(
      makeIssue(
        'LOW_CONFIDENCE_REVIEW',
        `저신뢰 단어 비율이 ${(lowConfidenceRatio * 100).toFixed(1)}%(${lowConfidenceWordCount}/${wordCount})로 기준 ${(policy.lowConfidenceRatioThreshold * 100).toFixed(1)}% 이상입니다. 재검토가 필요합니다.`,
        {
          lowConfidenceWordCount,
          wordCount,
          lowConfidenceRatio,
          lowConfidenceWordIndices,
          threshold: policy.lowConfidenceThreshold,
        },
      ),
    );
  }

  return {
    issues,
    metrics: {
      wordCount,
      lowConfidenceWordCount,
      lowConfidenceRatio,
    },
  };
}

/**
 * 유효한(양수 길이) 세그먼트인지 여부.
 */
function hasPositiveDuration(segment) {
  return segment.endMs > segment.startMs;
}

/**
 * 같은 화자 세그먼트 겹침 검사.
 * @returns {Map<string, object[]>} segmentId -> issues
 */
export function checkSameSpeakerOverlaps(segments, policy) {
  const bySpeaker = new Map();
  for (const segment of segments) {
    if (!hasPositiveDuration(segment)) continue;
    if (!bySpeaker.has(segment.speakerId)) {
      bySpeaker.set(segment.speakerId, []);
    }
    bySpeaker.get(segment.speakerId).push(segment);
  }

  const result = new Map();
  const addIssue = (segmentId, issue) => {
    if (!result.has(segmentId)) result.set(segmentId, []);
    result.get(segmentId).push(issue);
  };

  for (const group of bySpeaker.values()) {
    const sorted = [...group].sort(
      (a, b) =>
        a.startMs - b.startMs ||
        a.endMs - b.endMs ||
        (a.sourceIndex ?? 0) - (b.sourceIndex ?? 0),
    );
    for (let i = 0; i < sorted.length; i += 1) {
      for (let j = i + 1; j < sorted.length; j += 1) {
        const a = sorted[i];
        const b = sorted[j];
        const overlapMs = Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs);
        if (overlapMs > policy.overlapToleranceMs) {
          addIssue(
            a.id,
            makeIssue(
              'SAME_SPEAKER_OVERLAP',
              `같은 화자(${a.speakerId})의 세그먼트 ${b.id} 와 ${overlapMs}ms 겹칩니다(허용 ${policy.overlapToleranceMs}ms).`,
              {
                speakerId: a.speakerId,
                otherSegmentId: b.id,
                overlapMs,
                toleranceMs: policy.overlapToleranceMs,
              },
            ),
          );
          addIssue(
            b.id,
            makeIssue(
              'SAME_SPEAKER_OVERLAP',
              `같은 화자(${b.speakerId})의 세그먼트 ${a.id} 와 ${overlapMs}ms 겹칩니다(허용 ${policy.overlapToleranceMs}ms).`,
              {
                speakerId: b.speakerId,
                otherSegmentId: a.id,
                overlapMs,
                toleranceMs: policy.overlapToleranceMs,
              },
            ),
          );
        }
      }
    }
  }

  return result;
}

/**
 * 다른 화자 동시 발화 검사 및 구간 병합.
 * @returns {{ issuesBySegment: Map<string, object[]>, regions: object[] }}
 */
export function checkSimultaneousSpeech(segments) {
  const valid = segments.filter(hasPositiveDuration);
  const pairs = [];
  const issuesBySegment = new Map();
  const addIssue = (segmentId, issue) => {
    if (!issuesBySegment.has(segmentId)) issuesBySegment.set(segmentId, []);
    issuesBySegment.get(segmentId).push(issue);
  };

  for (let i = 0; i < valid.length; i += 1) {
    for (let j = i + 1; j < valid.length; j += 1) {
      const a = valid[i];
      const b = valid[j];
      if (a.speakerId === b.speakerId) continue;
      const startMs = Math.max(a.startMs, b.startMs);
      const endMs = Math.min(a.endMs, b.endMs);
      if (endMs > startMs) {
        const overlapMs = endMs - startMs;
        const speakerIds = [a.speakerId, b.speakerId].sort();
        const segmentIds = [a.id, b.id].sort();
        pairs.push({
          startMs,
          endMs,
          overlapMs,
          speakerIds,
          segmentIds,
          pairKey: `${segmentIds[0]}|${segmentIds[1]}`,
        });
        addIssue(
          a.id,
          makeIssue(
            'SIMULTANEOUS_SPEECH',
            `다른 화자(${b.speakerId})의 세그먼트 ${b.id} 와 ${startMs}~${endMs}ms(${overlapMs}ms) 동시 발화합니다.`,
            {
              otherSegmentId: b.id,
              otherSpeakerId: b.speakerId,
              overlapStartMs: startMs,
              overlapEndMs: endMs,
              overlapMs,
            },
          ),
        );
        addIssue(
          b.id,
          makeIssue(
            'SIMULTANEOUS_SPEECH',
            `다른 화자(${a.speakerId})의 세그먼트 ${a.id} 와 ${startMs}~${endMs}ms(${overlapMs}ms) 동시 발화합니다.`,
            {
              otherSegmentId: a.id,
              otherSpeakerId: a.speakerId,
              overlapStartMs: startMs,
              overlapEndMs: endMs,
              overlapMs,
            },
          ),
        );
      }
    }
  }

  pairs.sort(
    (a, b) =>
      a.startMs - b.startMs ||
      a.endMs - b.endMs ||
      a.pairKey.localeCompare(b.pairKey),
  );

  const pairsBySpeakerKey = new Map();
  for (const pair of pairs) {
    const speakerKey = pair.speakerIds.join('|');
    if (!pairsBySpeakerKey.has(speakerKey)) {
      pairsBySpeakerKey.set(speakerKey, []);
    }
    pairsBySpeakerKey.get(speakerKey).push(pair);
  }

  const regions = [];
  for (const [speakerKey, keyPairs] of pairsBySpeakerKey) {
    let current = null;
    for (const pair of keyPairs) {
      if (current && pair.startMs <= current.endMs) {
        current.endMs = Math.max(current.endMs, pair.endMs);
        for (const id of pair.segmentIds) {
          if (!current.segmentIds.includes(id)) current.segmentIds.push(id);
        }
      } else {
        current = {
          speakerKey,
          startMs: pair.startMs,
          endMs: pair.endMs,
          speakerIds: [...pair.speakerIds],
          segmentIds: [...pair.segmentIds],
        };
        regions.push(current);
      }
    }
  }

  regions.sort(
    (a, b) =>
      a.startMs - b.startMs ||
      a.endMs - b.endMs ||
      a.speakerKey.localeCompare(b.speakerKey),
  );

  const normalizedRegions = regions.map((region) => ({
    startMs: region.startMs,
    endMs: region.endMs,
    durationMs: region.endMs - region.startMs,
    speakerIds: region.speakerIds,
    segmentIds: [...region.segmentIds].sort(),
  }));

  return { issuesBySegment, regions: normalizedRegions };
}

/**
 * 화자 수·화자 전환·빠른 전환 구간 검사.
 */
export function checkSpeakersAndTransitions(segments, policy) {
  const speakerIds = [];
  const seen = new Set();
  for (const segment of segments) {
    if (!seen.has(segment.speakerId)) {
      seen.add(segment.speakerId);
      speakerIds.push(segment.speakerId);
    }
  }
  const globalIssues = [];
  if (speakerIds.length > policy.maxSpeakers) {
    globalIssues.push(
      makeIssue(
        'TOO_MANY_SPEAKERS',
        `화자 수(${speakerIds.length}명)가 최대 허용 화자 수(${policy.maxSpeakers}명)를 초과합니다.`,
        { speakerIds, speakerCount: speakerIds.length, maxSpeakers: policy.maxSpeakers },
      ),
    );
  }

  const ordered = [...segments]
    .filter(hasPositiveDuration)
    .sort(
      (a, b) =>
        a.startMs - b.startMs ||
        a.endMs - b.endMs ||
        (a.sourceIndex ?? 0) - (b.sourceIndex ?? 0),
    );

  const transitions = [];
  for (let i = 1; i < ordered.length; i += 1) {
    const prev = ordered[i - 1];
    const curr = ordered[i];
    if (prev.speakerId !== curr.speakerId) {
      transitions.push({
        timeMs: curr.startMs,
        fromSegmentId: prev.id,
        toSegmentId: curr.id,
        fromSpeakerId: prev.speakerId,
        toSpeakerId: curr.speakerId,
      });
    }
  }

  // 슬라이딩 윈도우로 전환 급증 구간을 찾고, 겹치는 구간은 병합한다.
  const windowMs = policy.transitionWindowMs;
  const threshold = policy.maxTransitionsPerWindow;
  const rawWindows = [];
  let windowStart = 0;
  for (let end = 0; end < transitions.length; end += 1) {
    const endTime = transitions[end].timeMs;
    while (
      windowStart < end &&
      transitions[windowStart].timeMs < endTime - windowMs
    ) {
      windowStart += 1;
    }
    const count = end - windowStart + 1;
    if (count >= threshold) {
      rawWindows.push({ startIndex: windowStart, endIndex: end });
    }
  }

  const mergedWindows = [];
  for (const win of rawWindows) {
    const last = mergedWindows[mergedWindows.length - 1];
    if (last && win.startIndex <= last.endIndex) {
      last.endIndex = Math.max(last.endIndex, win.endIndex);
    } else {
      mergedWindows.push({ ...win });
    }
  }

  const rapidWindows = mergedWindows.map((win) => {
    const involved = transitions.slice(win.startIndex, win.endIndex + 1);
    const segmentIds = [];
    for (const transition of involved) {
      if (!segmentIds.includes(transition.fromSegmentId)) {
        segmentIds.push(transition.fromSegmentId);
      }
      if (!segmentIds.includes(transition.toSegmentId)) {
        segmentIds.push(transition.toSegmentId);
      }
    }
    return {
      startMs: transitions[win.startIndex].timeMs,
      endMs: transitions[win.endIndex].timeMs,
      transitionCount: involved.length,
      windowMs,
      threshold,
      segmentIds,
      transitions: involved,
    };
  });

  const issuesBySegment = new Map();
  for (const win of rapidWindows) {
    for (const segmentId of win.segmentIds) {
      if (!issuesBySegment.has(segmentId)) issuesBySegment.set(segmentId, []);
      issuesBySegment.get(segmentId).push(
        makeIssue(
          'RAPID_SPEAKER_TRANSITION',
          `${win.startMs}~${win.endMs}ms 구간에서 화자 전환이 ${win.transitionCount}회 발생했습니다(기준 ${win.threshold}회 / ${win.windowMs}ms).`,
          {
            windowStartMs: win.startMs,
            windowEndMs: win.endMs,
            transitionCount: win.transitionCount,
            threshold: win.threshold,
            windowMs: win.windowMs,
          },
        ),
      );
    }
  }

  return {
    globalIssues,
    transitions,
    rapidWindows,
    issuesBySegment,
    speakerIds,
  };
}

/**
 * 중복 세그먼트 ID 검사.
 */
export function checkDuplicateIds(segments) {
  const counts = new Map();
  for (const segment of segments) {
    counts.set(segment.id, (counts.get(segment.id) ?? 0) + 1);
  }
  const issuesBySegment = new Map();
  for (const segment of segments) {
    if ((counts.get(segment.id) ?? 0) > 1 && !issuesBySegment.has(segment.id)) {
      issuesBySegment.set(segment.id, [
        makeIssue(
          'DUPLICATE_SEGMENT_ID',
          `세그먼트 ID ${segment.id} 가 ${counts.get(segment.id)}번 사용되었습니다.`,
          { segmentId: segment.id, count: counts.get(segment.id) },
        ),
      ]);
    }
  }
  return issuesBySegment;
}
