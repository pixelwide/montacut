/**
 * 타임라인 갭·블랙 프레임·프리즈 프레임 탐지기 (의존성 없는 순수 ESM 모듈)
 *
 * 입력은 모두 합성/일반 JSON 데이터이며 실제 미디어 파일에는 접근하지 않는다.
 */

const EPS = 1e-9;

export const KIND_ORDER = Object.freeze({
  gap: 0,
  black: 1,
  freeze: 2,
});

export const KIND_LABELS = Object.freeze({
  gap: '갭',
  black: '블랙 프레임',
  freeze: '프리즈 프레임',
});

export const STATUS_LABELS = Object.freeze({
  pass: '통과',
  warning: '경고',
  error: '오류',
});

export const REASON_CODES = Object.freeze({
  PASS: 'PASS',
  ERR_INVALID_INPUT: 'ERR_INVALID_INPUT',
  ERR_INVALID_POLICY: 'ERR_INVALID_POLICY',
  ERR_INVALID_CLIP: 'ERR_INVALID_CLIP',
  ERR_INVALID_ID: 'ERR_INVALID_ID',
  ERR_INVALID_TRACK: 'ERR_INVALID_TRACK',
  ERR_INVALID_START: 'ERR_INVALID_START',
  ERR_INVALID_DURATION: 'ERR_INVALID_DURATION',
  ERR_DUPLICATE_ID: 'ERR_DUPLICATE_ID',
  ERR_OVERLAP: 'ERR_OVERLAP',
  ERR_INVALID_SAMPLE: 'ERR_INVALID_SAMPLE',
  ERR_DUPLICATE_SAMPLE_TIME: 'ERR_DUPLICATE_SAMPLE_TIME',
  WARN_GAP: 'WARN_GAP',
  WARN_BLACK: 'WARN_BLACK',
  WARN_FREEZE: 'WARN_FREEZE',
});

export const REASON_TEXT = Object.freeze({
  PASS: '탐지된 갭·블랙·프리즈 구간이 없습니다.',
  ERR_INVALID_INPUT: '입력 형식이 올바르지 않습니다.',
  ERR_INVALID_POLICY: '정책 값이 유효하지 않습니다.',
  ERR_INVALID_CLIP: '클립 항목이 올바르지 않습니다.',
  ERR_INVALID_ID: '클립 ID가 비어 있거나 문자열이 아닙니다.',
  ERR_INVALID_TRACK: '클립 트랙이 비어 있거나 문자열이 아닙니다.',
  ERR_INVALID_START: '클립 시작 시각이 0 이상의 유한한 숫자가 아닙니다.',
  ERR_INVALID_DURATION: '클립 길이가 0보다 큰 유한한 숫자가 아닙니다.',
  ERR_DUPLICATE_ID: '중복된 클립 ID가 있습니다.',
  ERR_OVERLAP: '같은 트랙의 클립이 겹칩니다.',
  ERR_INVALID_SAMPLE: '프레임 통계 샘플 값이 유효하지 않습니다.',
  ERR_DUPLICATE_SAMPLE_TIME: '같은 시각의 프레임 통계 샘플이 중복되었습니다.',
  WARN_GAP: '같은 트랙 클립 사이 허용 갭 시간을 초과했습니다.',
  WARN_BLACK: '블랙 프레임이 최소 지속 시간 이상 이어졌습니다.',
  WARN_FREEZE: '프리즈 프레임이 최소 지속 시간 이상 이어졌습니다.',
});

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function compareStrings(a, b) {
  const sa = String(a ?? '');
  const sb = String(b ?? '');
  if (sa < sb) return -1;
  if (sa > sb) return 1;
  return 0;
}

function makeError(code, detail = {}) {
  return {
    code,
    reason: REASON_TEXT[code] ?? REASON_TEXT.ERR_INVALID_INPUT,
    ...detail,
  };
}

export function validatePolicy(policy) {
  const errors = [];
  if (!isPlainObject(policy)) {
    errors.push(makeError(REASON_CODES.ERR_INVALID_POLICY, { field: 'policy' }));
    return { valid: false, normalized: null, errors };
  }

  const rules = [
    ['allowedGap', (v) => isFiniteNumber(v) && v >= 0],
    ['blackBrightness', (v) => isFiniteNumber(v) && v >= 0 && v <= 1],
    ['freezeDiff', (v) => isFiniteNumber(v) && v >= 0 && v <= 1],
    ['minDuration', (v) => isFiniteNumber(v) && v >= 0],
  ];

  for (const [field, check] of rules) {
    if (!check(policy[field])) {
      errors.push(makeError(REASON_CODES.ERR_INVALID_POLICY, { field }));
    }
  }

  if (errors.length > 0) {
    return { valid: false, normalized: null, errors };
  }

  return {
    valid: true,
    normalized: {
      allowedGap: policy.allowedGap,
      blackBrightness: policy.blackBrightness,
      freezeDiff: policy.freezeDiff,
      minDuration: policy.minDuration,
    },
    errors,
  };
}

export function validateClips(clips) {
  const errors = [];
  const validClips = [];

  if (!Array.isArray(clips)) {
    errors.push(makeError(REASON_CODES.ERR_INVALID_INPUT, { field: 'clips' }));
    return { clips: validClips, errors };
  }

  clips.forEach((clip, index) => {
    if (!isPlainObject(clip)) {
      errors.push(makeError(REASON_CODES.ERR_INVALID_CLIP, { index }));
      return;
    }

    let ok = true;
    const idValid = isNonEmptyString(clip.id);
    const trackValid = isNonEmptyString(clip.track);
    const startValid = isFiniteNumber(clip.start) && clip.start >= 0;
    const durationValid = isFiniteNumber(clip.duration) && clip.duration > 0;

    if (!idValid) {
      errors.push(
        makeError(REASON_CODES.ERR_INVALID_ID, { index, clipId: clip.id ?? null }),
      );
      ok = false;
    }
    if (!trackValid) {
      errors.push(
        makeError(REASON_CODES.ERR_INVALID_TRACK, {
          index,
          clipId: idValid ? clip.id : null,
          track: clip.track ?? null,
        }),
      );
      ok = false;
    }
    if (!startValid) {
      errors.push(
        makeError(REASON_CODES.ERR_INVALID_START, {
          index,
          clipId: idValid ? clip.id : null,
          start: clip.start ?? null,
        }),
      );
      ok = false;
    }
    if (!durationValid) {
      errors.push(
        makeError(REASON_CODES.ERR_INVALID_DURATION, {
          index,
          clipId: idValid ? clip.id : null,
          duration: clip.duration ?? null,
        }),
      );
      ok = false;
    }

    if (ok) {
      validClips.push({
        id: clip.id,
        track: clip.track,
        start: clip.start,
        duration: clip.duration,
        end: clip.start + clip.duration,
        index,
      });
    }
  });

  // 중복 ID 검사 (유효한 ID 전체 대상)
  const idCounts = new Map();
  for (const clip of validClips) {
    idCounts.set(clip.id, (idCounts.get(clip.id) ?? 0) + 1);
  }
  for (const [id, count] of idCounts) {
    if (count > 1) {
      errors.push(makeError(REASON_CODES.ERR_DUPLICATE_ID, { id, count }));
    }
  }

  // 같은 트랙 겹침 검사
  const byTrack = new Map();
  for (const clip of validClips) {
    if (!byTrack.has(clip.track)) byTrack.set(clip.track, []);
    byTrack.get(clip.track).push(clip);
  }

  for (const track of [...byTrack.keys()].sort(compareStrings)) {
    const trackClips = byTrack.get(track).slice().sort(compareClips);
    for (let i = 0; i < trackClips.length - 1; i += 1) {
      const cur = trackClips[i];
      const next = trackClips[i + 1];
      if (cur.end > next.start + EPS) {
        const overlapEnd = Math.min(cur.end, next.end);
        errors.push(
          makeError(REASON_CODES.ERR_OVERLAP, {
            track,
            clipIds: [cur.id, next.id],
            start: next.start,
            end: overlapEnd,
            duration: Math.max(0, overlapEnd - next.start),
          }),
        );
      }
    }
  }

  return { clips: validClips, errors };
}

export function validateSamples(samples) {
  const errors = [];
  const validSamples = [];

  if (!Array.isArray(samples)) {
    errors.push(makeError(REASON_CODES.ERR_INVALID_INPUT, { field: 'samples' }));
    return { samples: validSamples, errors };
  }

  samples.forEach((sample, index) => {
    if (!isPlainObject(sample)) {
      errors.push(makeError(REASON_CODES.ERR_INVALID_SAMPLE, { index, field: 'sample' }));
      return;
    }

    let ok = true;
    if (!isFiniteNumber(sample.time) || sample.time < 0) {
      errors.push(makeError(REASON_CODES.ERR_INVALID_SAMPLE, { index, field: 'time' }));
      ok = false;
    }
    if (
      !isFiniteNumber(sample.brightness) ||
      sample.brightness < 0 ||
      sample.brightness > 1
    ) {
      errors.push(
        makeError(REASON_CODES.ERR_INVALID_SAMPLE, { index, field: 'brightness' }),
      );
      ok = false;
    }
    if (!isFiniteNumber(sample.diff) || sample.diff < 0 || sample.diff > 1) {
      errors.push(makeError(REASON_CODES.ERR_INVALID_SAMPLE, { index, field: 'diff' }));
      ok = false;
    }

    if (ok) {
      validSamples.push({
        time: sample.time,
        brightness: sample.brightness,
        diff: sample.diff,
        index,
      });
    }
  });

  const sorted = validSamples.slice().sort((a, b) => {
    if (a.time !== b.time) return a.time - b.time;
    return a.index - b.index;
  });

  for (let i = 0; i < sorted.length - 1; i += 1) {
    if (Math.abs(sorted[i + 1].time - sorted[i].time) <= EPS) {
      errors.push(
        makeError(REASON_CODES.ERR_DUPLICATE_SAMPLE_TIME, {
          time: sorted[i].time,
          indices: [sorted[i].index, sorted[i + 1].index],
        }),
      );
    }
  }

  return { samples: sorted, errors };
}

function compareClips(a, b) {
  if (a.start !== b.start) return a.start - b.start;
  const byId = compareStrings(a.id, b.id);
  if (byId !== 0) return byId;
  return a.index - b.index;
}

export function compareDetections(a, b) {
  if (a.start !== b.start) return a.start - b.start;
  const orderA = KIND_ORDER[a.kind] ?? 99;
  const orderB = KIND_ORDER[b.kind] ?? 99;
  if (orderA !== orderB) return orderA - orderB;
  const byTrack = compareStrings(a.track ?? '', b.track ?? '');
  if (byTrack !== 0) return byTrack;
  if (a.end !== b.end) return a.end - b.end;
  return compareStrings((a.clipIds ?? []).join(','), (b.clipIds ?? []).join(','));
}

export function detectGaps(validClips, policy) {
  const detections = [];
  if (!policy) return detections;

  const byTrack = new Map();
  for (const clip of validClips) {
    if (!byTrack.has(clip.track)) byTrack.set(clip.track, []);
    byTrack.get(clip.track).push(clip);
  }

  for (const track of [...byTrack.keys()].sort(compareStrings)) {
    const trackClips = byTrack.get(track).slice().sort(compareClips);
    for (let i = 0; i < trackClips.length - 1; i += 1) {
      const cur = trackClips[i];
      const next = trackClips[i + 1];
      const gapStart = cur.end;
      const gapEnd = next.start;
      const duration = gapEnd - gapStart;
      if (duration > policy.allowedGap + EPS) {
        detections.push({
          kind: 'gap',
          code: REASON_CODES.WARN_GAP,
          reason: REASON_TEXT.WARN_GAP,
          track,
          start: gapStart,
          end: gapEnd,
          duration,
          clipIds: [cur.id, next.id],
        });
      }
    }
  }

  return detections;
}

function collectRuns(sortedSamples, predicate, policy, buildDetection) {
  const detections = [];
  let run = null;

  const flush = () => {
    if (!run) return;
    const duration = run.end - run.start;
    if (duration + EPS >= policy.minDuration) {
      detections.push(buildDetection(run, duration));
    }
    run = null;
  };

  for (const sample of sortedSamples) {
    if (predicate(sample)) {
      if (!run) {
        run = { start: sample.time, end: sample.time, sampleCount: 0 };
      }
      run.end = sample.time;
      run.sampleCount += 1;
    } else {
      flush();
    }
  }
  flush();

  return detections;
}

export function detectFrameIssues(sortedSamples, policy) {
  if (!policy) return [];

  const black = collectRuns(
    sortedSamples,
    (sample) => sample.brightness <= policy.blackBrightness + EPS,
    policy,
    (run, duration) => ({
      kind: 'black',
      code: REASON_CODES.WARN_BLACK,
      reason: REASON_TEXT.WARN_BLACK,
      start: run.start,
      end: run.end,
      duration,
      sampleCount: run.sampleCount,
    }),
  );

  const freeze = collectRuns(
    sortedSamples,
    (sample) => sample.diff <= policy.freezeDiff + EPS,
    policy,
    (run, duration) => ({
      kind: 'freeze',
      code: REASON_CODES.WARN_FREEZE,
      reason: REASON_TEXT.WARN_FREEZE,
      start: run.start,
      end: run.end,
      duration,
      sampleCount: run.sampleCount,
    }),
  );

  return [...black, ...freeze];
}

/**
 * 타임라인 입력을 검사해 판정 결과 객체를 반환한다.
 *
 * @param {{clips: Array, samples: Array, policy: Object}} input
 * @returns {Object} 판정 결과
 */
export function analyzeTimeline(input) {
  const errors = [];
  const safeInput = isPlainObject(input) ? input : {};

  if (!isPlainObject(input)) {
    errors.push(makeError(REASON_CODES.ERR_INVALID_INPUT, { field: 'input' }));
  }

  const policyResult = validatePolicy(safeInput.policy);
  errors.push(...policyResult.errors);

  const clipResult = validateClips(safeInput.clips);
  errors.push(...clipResult.errors);

  const sampleResult = validateSamples(safeInput.samples);
  errors.push(...sampleResult.errors);

  let detections = [];
  if (policyResult.valid) {
    detections = [
      ...detectGaps(clipResult.clips, policyResult.normalized),
      ...detectFrameIssues(sampleResult.samples, policyResult.normalized),
    ].sort(compareDetections);
  }

  const status =
    errors.length > 0 ? 'error' : detections.length > 0 ? 'warning' : 'pass';

  const reasonCodes = [];
  for (const issue of errors) {
    if (!reasonCodes.includes(issue.code)) reasonCodes.push(issue.code);
  }
  for (const detection of detections) {
    if (!reasonCodes.includes(detection.code)) reasonCodes.push(detection.code);
  }
  if (reasonCodes.length === 0) reasonCodes.push(REASON_CODES.PASS);

  const tracks = new Set(clipResult.clips.map((clip) => clip.track));
  const gapCount = detections.filter((d) => d.kind === 'gap').length;
  const blackCount = detections.filter((d) => d.kind === 'black').length;
  const freezeCount = detections.filter((d) => d.kind === 'freeze').length;

  return {
    status,
    reasonCodes,
    summary: {
      clipCount: clipResult.clips.length,
      trackCount: tracks.size,
      sampleCount: sampleResult.samples.length,
      errorCount: errors.length,
      warningCount: detections.length,
      gapCount,
      blackCount,
      freezeCount,
    },
    errors,
    detections,
    policy: policyResult.valid ? policyResult.normalized : null,
  };
}

export { EPS };
