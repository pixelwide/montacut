/**
 * 타임라인 입력 전체를 분석해 클립별 정합 계획 JSON 구조를 만든다.
 */

import { normalizeFps, describeFps } from './fps.mjs';
import {
  validateTimecode,
  framesToTimecode,
  framesPerDay,
  frameToSeconds,
} from './timecode.mjs';
import { buildFrameMapping } from './mapping.mjs';
import { computeAudioAlignment } from './audio.mjs';
import { normalizePolicy } from './policy.mjs';

export class AnalyzerInputError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'AnalyzerInputError';
    this.code = code;
    this.details = details;
  }
}

const STATUS_RANK = { pass: 0, warning: 1, error: 2 };

function worstStatus(statuses) {
  let worst = 'pass';
  for (const status of statuses) {
    if (STATUS_RANK[status] > STATUS_RANK[worst]) worst = status;
  }
  return worst;
}

function normalizeTimeline(raw) {
  if (raw === undefined || raw === null) {
    throw new AnalyzerInputError('MISSING_TIMELINE', 'timeline 설정이 필요합니다.');
  }
  let fpsInput;
  let dropFrame = false;
  let startTimecode;
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    fpsInput = raw.fps;
    dropFrame = raw.dropFrame === undefined ? false : raw.dropFrame;
    startTimecode = raw.startTimecode;
  } else {
    fpsInput = raw;
  }
  if (fpsInput === undefined) {
    throw new AnalyzerInputError('MISSING_TIMELINE_FPS', 'timeline.fps가 필요합니다.');
  }
  if (typeof dropFrame !== 'boolean') {
    throw new AnalyzerInputError(
      'INVALID_TIMELINE_DROPFRAME',
      `timeline.dropFrame은 boolean이어야 합니다: ${dropFrame}`,
      { dropFrame },
    );
  }

  let fps;
  try {
    fps = normalizeFps(fpsInput);
  } catch (error) {
    throw new AnalyzerInputError('UNSUPPORTED_TIMELINE_FPS', error.message, {
      fps: fpsInput,
    });
  }
  if (dropFrame && !fps.supportsDropFrame) {
    throw new AnalyzerInputError(
      'DROP_FRAME_UNSUPPORTED',
      `타임라인 ${fps.label} fps는 드롭프레임을 지원하지 않습니다.`,
      { fps: fps.label },
    );
  }

  const effectiveStart = startTimecode ?? (dropFrame ? '00:00:00;00' : '00:00:00:00');
  const parsed = validateTimecode(effectiveStart, fps, { dropFrame });
  if (!parsed.valid) {
    throw new AnalyzerInputError(
      'INVALID_TIMELINE_START_TIMECODE',
      `타임라인 시작 타임코드가 올바르지 않습니다: ${parsed.errors.map((e) => e.message).join(' / ')}`,
      { startTimecode: effectiveStart, errors: parsed.errors },
    );
  }

  return {
    fps,
    dropFrame,
    startTimecode: parsed.canonical,
    startFrame: parsed.frame,
  };
}

function wrapTimecode(frame, fps, dropFrame) {
  const day = framesPerDay(fps, { dropFrame });
  const wrapped = ((frame % day) + day) % day;
  return framesToTimecode(wrapped, fps, { dropFrame });
}

function buildChecks({ tcResult, placementErrors, mapping, audio, policy, sourceFps }) {
  const checks = [];

  checks.push({
    id: 'timecode',
    status: tcResult.valid ? 'pass' : 'error',
    message: tcResult.valid
      ? `소스 시작 타임코드 유효: ${tcResult.canonical} (프레임 ${tcResult.frame})`
      : `소스 시작 타임코드 오류 ${tcResult.errors.length}건: ${tcResult.errors
          .map((e) => e.code)
          .join(', ')}`,
    details: tcResult.valid
      ? { canonical: tcResult.canonical, frame: tcResult.frame }
      : { errors: tcResult.errors },
  });

  if (placementErrors.length > 0) {
    checks.push({
      id: 'timelinePlacement',
      status: 'error',
      message: `타임라인 시작 타임코드 오류 ${placementErrors.length}건: ${placementErrors
        .map((e) => e.code)
        .join(', ')}`,
      details: { errors: placementErrors },
    });
  }

  const duplicateCount = mapping.duplicates.count;
  checks.push({
    id: 'mapping.duplicates',
    status:
      duplicateCount === 0 ? 'pass' : policy.allowDuplicates ? 'warning' : 'error',
    message:
      duplicateCount === 0
        ? '중복 프레임 없음'
        : policy.allowDuplicates
          ? `중복 프레임 ${duplicateCount}개 발생(정책상 허용, 검수 권장)`
          : `중복 프레임 ${duplicateCount}개 발생(정책상 불허)`,
    details: {
      count: duplicateCount,
      allowed: policy.allowDuplicates,
      positions: mapping.duplicates.positions.slice(0, 20),
    },
  });

  const dropCount = mapping.drops.count;
  checks.push({
    id: 'mapping.drops',
    status: dropCount === 0 ? 'pass' : policy.allowDrops ? 'warning' : 'error',
    message:
      dropCount === 0
        ? '누락 프레임 없음'
        : policy.allowDrops
          ? `누락 프레임 ${dropCount}개 발생(정책상 허용, 검수 권장)`
          : `누락 프레임 ${dropCount}개 발생(정책상 불허)`,
    details: {
      count: dropCount,
      allowed: policy.allowDrops,
      positions: mapping.drops.positions.slice(0, 20),
    },
  });

  const driftFramesAbs = Math.max(
    Math.abs(mapping.endDriftFrames),
    mapping.maxAbsAlignmentErrorFrames,
  );
  const driftExceeded = driftFramesAbs > policy.toleranceFrames + 1e-9;
  checks.push({
    id: 'drift',
    status: driftExceeded ? 'error' : 'pass',
    message: driftExceeded
      ? `누적 오차가 허용 범위를 초과했습니다: 최대 ${driftFramesAbs.toFixed(4)}프레임 (허용 ${policy.toleranceFrames}프레임, 끝 드리프트 ${mapping.endDriftMs.toFixed(4)}ms)`
      : `누적 오차 허용 범위 내: 끝 드리프트 ${mapping.endDriftMs.toFixed(4)}ms, 최대 정렬 오차 ${mapping.maxAbsAlignmentErrorMs.toFixed(4)}ms (허용 ${policy.toleranceFrames}프레임)`,
    details: {
      endDriftMs: mapping.endDriftMs,
      endDriftFrames: mapping.endDriftFrames,
      maxAbsAlignmentErrorMs: mapping.maxAbsAlignmentErrorMs,
      maxAbsAlignmentErrorFrames: mapping.maxAbsAlignmentErrorFrames,
      toleranceFrames: policy.toleranceFrames,
      exceeded: driftExceeded,
    },
  });

  checks.push({
    id: 'audio.boundary',
    status: audio.status,
    message:
      audio.endSampleMismatch === 0
        ? `오디오 샘플 경계 일치: ${audio.timelineSamples}샘플 (${policy.audioSampleRate}Hz)`
        : `오디오 끝 샘플 어긋남 ${audio.endSampleMismatch}샘플 (소스 ${audio.sourceSamples} vs 타임라인 ${audio.timelineSamples}, 허용 ${audio.toleranceSamples}샘플)`,
    details: {
      sourceSamples: audio.sourceSamples,
      timelineSamples: audio.timelineSamples,
      endSampleDelta: audio.endSampleDelta,
      endSampleMismatch: audio.endSampleMismatch,
      toleranceSamples: audio.toleranceSamples,
      maxBoundaryMisalignmentSamples: audio.maxBoundaryMisalignmentSamples,
    },
  });

  return checks;
}

function buildRecommendedPlan({ mapping, audio, status, tcResult }) {
  const notes = [];
  if (!tcResult.valid) {
    notes.push('소스 시작 타임코드 오류를 수정한 뒤 재검사하세요.');
  }
  if (mapping.duplicates.count > 0) {
    notes.push(
      `타임라인이 소스보다 빨라 ${mapping.duplicates.count}개 타임라인 프레임에서 소스 프레임이 반복됩니다(nearest/duplicate).`,
    );
  }
  if (mapping.drops.count > 0) {
    notes.push(
      `타임라인이 소스보다 느려 ${mapping.drops.count}개 소스 프레임이 누락됩니다(drop).`,
    );
  }
  if (audio.endSampleMismatch > 0) {
    notes.push(
      `클립 끝 오디오 샘플이 ${audio.endSampleMismatch}샘플 어긋납니다(허용 ${audio.toleranceSamples}샘플).`,
    );
  }
  if (notes.length === 0 && status === 'pass') {
    notes.push('추가 조치 없이 그대로 배치할 수 있습니다.');
  }

  return {
    mappingMode: mapping.mode,
    strategy: mapping.strategy,
    expectedDuplicateFrames: mapping.duplicates.count,
    expectedDroppedFrames: mapping.drops.count,
    accumulatedErrorMs: mapping.endDriftMs,
    maxAlignmentErrorMs: mapping.maxAbsAlignmentErrorMs,
    audioSampleDelta: audio.endSampleDelta,
    audioToleranceSamples: audio.toleranceSamples,
    verdict: status,
    action: status === 'pass' ? 'accept' : status === 'warning' ? 'review' : 'fix',
    notes,
  };
}

/**
 * @param {object} input
 * @param {string} [input.name]
 * @param {string} [input.description]
 * @param {{fps:number|string|object, dropFrame?:boolean, startTimecode?:string}|number|string} input.timeline
 * @param {object} [input.policy]
 * @param {Array<object>} input.clips
 */
export function analyzeTimeline(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new AnalyzerInputError('INVALID_INPUT', '입력은 객체여야 합니다.');
  }
  const timeline = normalizeTimeline(input.timeline);
  const policy = normalizePolicy(input.policy ?? {});

  if (!Array.isArray(input.clips) || input.clips.length === 0) {
    throw new AnalyzerInputError('MISSING_CLIPS', 'clips는 1개 이상의 배열이어야 합니다.');
  }

  let cursorFrame = timeline.startFrame;
  const clips = [];

  // 희소 배열의 빈 슬롯도 클립으로 보고 검증한다(forEach는 빈 슬롯을 건너뜀).
  Array.from(input.clips).forEach((rawClip, index) => {
    if (rawClip === null || typeof rawClip !== 'object' || Array.isArray(rawClip)) {
      throw new AnalyzerInputError(
        'INVALID_CLIP',
        `clips[${index}]는 객체여야 합니다.`,
        { index },
      );
    }

    const id =
      typeof rawClip.id === 'string' && rawClip.id.trim() !== ''
        ? rawClip.id
        : `clip-${index + 1}`;
    const label =
      typeof rawClip.label === 'string' && rawClip.label.trim() !== ''
        ? rawClip.label
        : id;

    if (rawClip.sourceFps === undefined) {
      throw new AnalyzerInputError('MISSING_SOURCE_FPS', `클립 ${id}에 sourceFps가 필요합니다.`, {
        clipId: id,
      });
    }
    let sourceFps;
    try {
      sourceFps = normalizeFps(rawClip.sourceFps);
    } catch (error) {
      throw new AnalyzerInputError(
        'UNSUPPORTED_SOURCE_FPS',
        `클립 ${id}: ${error.message}`,
        { clipId: id, sourceFps: rawClip.sourceFps },
      );
    }
    if (!Number.isInteger(rawClip.lengthFrames) || rawClip.lengthFrames < 1) {
      throw new AnalyzerInputError(
        'INVALID_LENGTH',
        `클립 ${id}의 lengthFrames는 1 이상의 정수여야 합니다: ${rawClip.lengthFrames}`,
        { clipId: id, lengthFrames: rawClip.lengthFrames },
      );
    }
    if (rawClip.dropFrame !== undefined && typeof rawClip.dropFrame !== 'boolean') {
      throw new AnalyzerInputError(
        'INVALID_DROPFRAME',
        `클립 ${id}의 dropFrame은 boolean이어야 합니다: ${rawClip.dropFrame}`,
        { clipId: id, dropFrame: rawClip.dropFrame },
      );
    }
    const dropFrame = rawClip.dropFrame === true;
    const lengthFrames = rawClip.lengthFrames;
    const strategy = rawClip.strategy ?? 'nearest';

    const tcResult = validateTimecode(rawClip.startTimecode, sourceFps, { dropFrame });
    const mapping = buildFrameMapping({
      sourceFps,
      timelineFps: timeline.fps,
      lengthFrames,
      strategy,
    });

    const placementErrors = [];
    let timelineStartFrame;
    const hasExplicitStart =
      rawClip.timelineStartTimecode !== undefined && rawClip.timelineStartTimecode !== null;
    if (hasExplicitStart) {
      const placement = validateTimecode(rawClip.timelineStartTimecode, timeline.fps, {
        dropFrame: timeline.dropFrame,
      });
      if (placement.valid) {
        timelineStartFrame = placement.frame;
      } else {
        placementErrors.push(...placement.errors);
        timelineStartFrame = cursorFrame;
      }
    } else {
      timelineStartFrame = cursorFrame;
    }
    const timelineEndFrame = timelineStartFrame + mapping.timelineFrames;
    cursorFrame = timelineEndFrame;

    const audio = computeAudioAlignment({
      sourceFps,
      timelineFps: timeline.fps,
      sourceFrames: lengthFrames,
      timelineFrames: mapping.timelineFrames,
      sampleRate: policy.audioSampleRate,
      toleranceFrames: policy.toleranceFrames,
      audioToleranceSamples: policy.audioToleranceSamples,
    });

    const checks = buildChecks({
      tcResult,
      placementErrors,
      mapping,
      audio,
      policy,
      sourceFps,
    });
    const status = worstStatus(checks.map((check) => check.status));

    const sourceDurationSeconds = frameToSeconds(lengthFrames, sourceFps);
    const recommendedPlan = buildRecommendedPlan({ mapping, audio, status, tcResult });

    clips.push({
      id,
      label,
      source: {
        fps: describeFps(sourceFps),
        dropFrame,
        startTimecode: typeof rawClip.startTimecode === 'string' ? rawClip.startTimecode : null,
        startTimecodeCanonical: tcResult.canonical,
        startFrame: tcResult.frame,
        lengthFrames,
        durationSeconds: sourceDurationSeconds,
        durationMs: sourceDurationSeconds * 1000,
      },
      timelinePlacement: {
        startFrame: timelineStartFrame,
        endFrame: timelineEndFrame,
        durationFrames: mapping.timelineFrames,
        startTimecode: wrapTimecode(timelineStartFrame, timeline.fps, timeline.dropFrame),
        endTimecode: wrapTimecode(timelineEndFrame, timeline.fps, timeline.dropFrame),
        explicitStart: hasExplicitStart,
        errors: placementErrors,
      },
      timecode: {
        valid: tcResult.valid,
        canonical: tcResult.canonical,
        frame: tcResult.frame,
        dropFrame: tcResult.dropFrame,
        errors: tcResult.errors,
      },
      mapping: {
        ...mapping,
        sourceFps: sourceFps.label,
        timelineFps: timeline.fps.label,
      },
      audio,
      checks,
      status,
      recommendedPlan,
    });
  });

  const summary = {
    totalClips: clips.length,
    pass: clips.filter((c) => c.status === 'pass').length,
    warning: clips.filter((c) => c.status === 'warning').length,
    error: clips.filter((c) => c.status === 'error').length,
    overallStatus: worstStatus(clips.map((c) => c.status)),
    totalSourceFrames: clips.reduce((sum, c) => sum + c.source.lengthFrames, 0),
    totalTimelineFrames: clips.reduce((sum, c) => sum + c.timelinePlacement.durationFrames, 0),
    totalDuplicates: clips.reduce((sum, c) => sum + c.mapping.duplicates.count, 0),
    totalDrops: clips.reduce((sum, c) => sum + c.mapping.drops.count, 0),
    totalErrorChecks: clips.reduce(
      (sum, c) => sum + c.checks.filter((check) => check.status === 'error').length,
      0,
    ),
    totalWarningChecks: clips.reduce(
      (sum, c) => sum + c.checks.filter((check) => check.status === 'warning').length,
      0,
    ),
  };

  return {
    schemaVersion: 1,
    generator: 'cb-montatimecode/0.1.0',
    name: typeof input.name === 'string' ? input.name : 'untitled-timeline',
    description: typeof input.description === 'string' ? input.description : '',
    timeline: {
      fps: describeFps(timeline.fps),
      dropFrame: timeline.dropFrame,
      startTimecode: timeline.startTimecode,
      startFrame: timeline.startFrame,
    },
    policy,
    clips,
    summary,
  };
}
