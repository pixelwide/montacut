/**
 * 몬타컷 속도 램프·타임리맵 검사기 (순수 모듈, 외부 의존성 없음)
 *
 * 모든 입력은 합성 메타데이터(초/배속/보간 방식)만 다룬다.
 * 실제 미디어 파일에는 접근하지 않는다.
 */

export const SCHEMA_VERSION = 1;

export const DEFAULT_POLICY = Object.freeze({
  minSpeed: 0.1,
  maxSpeed: 8,
  frameAlign: false,
  maxRampSlope: 4,
  frameToleranceFrames: 1e-6,
});

const EPS = 1e-9;
const SPEED_EPS = 1e-12;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function safeString(value) {
  try {
    return String(value);
  } catch {
    try {
      const json = JSON.stringify(value);
      return json === undefined ? Object.prototype.toString.call(value) : json;
    } catch {
      return '[unserializable]';
    }
  }
}

function jsonSafeValue(value) {
  if (value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return safeString(value);
  }
}

/**
 * 원본 구간 [sourceStart, sourceEnd]의 편집 길이(초)를 계산한다.
 * - constant: D / v0
 * - linear:   D / (v1 - v0) * ln(v1 / v0) = D * log1p((v1-v0)/v0) / (v1-v0)
 *   (v1 === v0이면 constant와 동일)
 *
 * @param {{sourceStart:number, sourceEnd:number, speed:number, endSpeed?:number, interpolation?:string}} seg
 * @returns {number}
 */
export function computeEditedDuration(seg) {
  const duration = seg.sourceEnd - seg.sourceStart;
  if (!(duration > 0)) return 0;
  const v0 = seg.speed;
  const v1 = isFiniteNumber(seg.endSpeed) ? seg.endSpeed : v0;
  const delta = v1 - v0;
  const scale = Math.max(1, Math.abs(v0), Math.abs(v1));
  if (seg.interpolation !== 'linear' || Math.abs(delta) <= SPEED_EPS * scale) {
    return duration / v0;
  }
  return (duration * Math.log1p(delta / v0)) / delta;
}

function integrateOffset(seg, sourceOffset) {
  const duration = seg.sourceEnd - seg.sourceStart;
  if (!(duration > 0)) return 0;
  const clamped = Math.min(Math.max(sourceOffset, 0), duration);
  const v0 = seg.speed;
  const v1 = seg.endSpeed;
  const delta = v1 - v0;
  const scale = Math.max(1, Math.abs(v0), Math.abs(v1));
  if (seg.interpolation !== 'linear' || Math.abs(delta) <= SPEED_EPS * scale) {
    return clamped / v0;
  }
  return (duration / delta) * Math.log1p((delta * clamped) / (duration * v0));
}

function invertOffset(seg, editedOffset) {
  const duration = seg.sourceEnd - seg.sourceStart;
  if (!(duration > 0)) return 0;
  const length = seg.editedDuration;
  const clamped = Math.min(Math.max(editedOffset, 0), length);
  const v0 = seg.speed;
  const v1 = seg.endSpeed;
  const delta = v1 - v0;
  const scale = Math.max(1, Math.abs(v0), Math.abs(v1));
  if (seg.interpolation !== 'linear' || Math.abs(delta) <= SPEED_EPS * scale) {
    return Math.min(Math.max(clamped * v0, 0), duration);
  }
  const offset = ((duration * v0) / delta) * Math.expm1((clamped * delta) / duration);
  return Math.min(Math.max(offset, 0), duration);
}

function normalizePolicy(rawPolicy) {
  if (rawPolicy !== undefined && rawPolicy !== null && !isPlainObject(rawPolicy)) {
    throw new TypeError('policy는 객체여야 합니다.');
  }
  const policy = { ...DEFAULT_POLICY, ...(rawPolicy ?? {}) };
  if (!isFiniteNumber(policy.minSpeed) || policy.minSpeed <= 0) {
    throw new RangeError('policy.minSpeed는 0보다 큰 유한수여야 합니다.');
  }
  if (!isFiniteNumber(policy.maxSpeed) || policy.maxSpeed < policy.minSpeed) {
    throw new RangeError('policy.maxSpeed는 minSpeed 이상인 유한수여야 합니다.');
  }
  if (typeof policy.frameAlign !== 'boolean') {
    throw new TypeError('policy.frameAlign은 불리언이어야 합니다.');
  }
  if (!isFiniteNumber(policy.maxRampSlope) || policy.maxRampSlope <= 0) {
    throw new RangeError('policy.maxRampSlope는 0보다 큰 유한수여야 합니다.');
  }
  if (!isFiniteNumber(policy.frameToleranceFrames) || policy.frameToleranceFrames < 0) {
    throw new RangeError('policy.frameToleranceFrames는 0 이상의 유한수여야 합니다.');
  }
  return policy;
}

function validateTopLevel(input) {
  if (!isPlainObject(input)) {
    throw new TypeError('입력은 객체여야 합니다.');
  }
  if (!isFiniteNumber(input.sourceDuration) || input.sourceDuration <= 0) {
    throw new RangeError('sourceDuration은 0보다 큰 유한수여야 합니다.');
  }
  if (!isFiniteNumber(input.fps) || input.fps <= 0) {
    throw new RangeError('fps는 0보다 큰 유한수여야 합니다.');
  }
  if (!Array.isArray(input.segments)) {
    throw new TypeError('segments는 배열이어야 합니다.');
  }
  const policy = normalizePolicy(input.policy);
  return { sourceDuration: input.sourceDuration, fps: input.fps, policy };
}

function normalizeSegment(raw, index, policy, sourceDuration, fps) {
  const diagnostics = [];
  const id =
    isPlainObject(raw) && typeof raw.id === 'string' && raw.id.trim() !== ''
      ? raw.id
      : `segment-${index}`;

  const add = (code, severity, message, details) => {
    const diagnostic = { code, severity, message, segmentIndex: index, segmentId: id };
    if (details !== undefined) diagnostic.details = details;
    diagnostics.push(diagnostic);
  };

  if (!isPlainObject(raw)) {
    add('INVALID_SEGMENT', 'error', '구간이 객체가 아닙니다.', {
      receivedType: raw === null ? 'null' : typeof raw,
    });
    return {
      segment: {
        index,
        id,
        sourceStart: null,
        sourceEnd: null,
        sourceDuration: null,
        speed: null,
        endSpeed: null,
        interpolation: 'constant',
        rampSlope: null,
        computable: false,
        editedStart: null,
        editedEnd: null,
        editedDuration: null,
        frameStart: null,
        frameEnd: null,
        startAlignmentErrorFrames: null,
        endAlignmentErrorFrames: null,
        alignmentErrorFrames: null,
        alignmentErrorSeconds: null,
      },
      diagnostics,
    };
  }

  const startFinite = isFiniteNumber(raw.sourceStart);
  const endFinite = isFiniteNumber(raw.sourceEnd);
  const sourceStart = startFinite ? raw.sourceStart : null;
  const sourceEnd = endFinite ? raw.sourceEnd : null;

  if (!startFinite) {
    add('INVALID_TIME', 'error', 'sourceStart가 유한한 숫자가 아닙니다.', {
      field: 'sourceStart',
      value: jsonSafeValue(raw.sourceStart),
    });
  }
  if (!endFinite) {
    add('INVALID_TIME', 'error', 'sourceEnd가 유한한 숫자가 아닙니다.', {
      field: 'sourceEnd',
      value: jsonSafeValue(raw.sourceEnd),
    });
  }

  let rangeValid = false;
  if (startFinite && endFinite) {
    if (sourceEnd < sourceStart) {
      add('REVERSED_RANGE', 'error', '구간의 끝이 시작보다 이전입니다(역순).', {
        sourceStart,
        sourceEnd,
      });
    } else if (sourceEnd === sourceStart) {
      add('EMPTY_RANGE', 'error', '구간 길이가 0입니다.', { sourceStart, sourceEnd });
    } else {
      rangeValid = true;
    }
    if (sourceStart < 0 || sourceEnd < 0) {
      add('NEGATIVE_TIME', 'error', '원본 시각에 음수가 포함되어 있습니다.', {
        sourceStart,
        sourceEnd,
      });
    }
    if (sourceEnd > sourceDuration + EPS) {
      add('OUT_OF_DURATION', 'error', '구간 끝이 원본 길이를 초과합니다.', {
        sourceEnd,
        sourceDuration,
        overshootSeconds: sourceEnd - sourceDuration,
      });
    }
  }

  const interpolationRaw = raw.interpolation === undefined ? 'constant' : raw.interpolation;
  const interpolationValid = interpolationRaw === 'constant' || interpolationRaw === 'linear';
  const interpolation =
    typeof interpolationRaw === 'string' ? interpolationRaw : safeString(interpolationRaw);
  if (!interpolationValid) {
    add('INVALID_INTERPOLATION', 'error', '보간 방식은 constant 또는 linear여야 합니다.', {
      value: jsonSafeValue(interpolationRaw),
    });
  }

  const speedFinite = isFiniteNumber(raw.speed);
  const speed = speedFinite ? raw.speed : null;
  let speedValid = false;
  if (!speedFinite) {
    add('INVALID_SPEED', 'error', 'speed가 유한한 숫자가 아닙니다.', {
      field: 'speed',
      value: jsonSafeValue(raw.speed),
    });
  } else if (speed < 0) {
    add('NEGATIVE_SPEED', 'error', '음수 배속(역재생)은 지원하지 않습니다.', {
      field: 'speed',
      value: speed,
    });
  } else if (speed === 0) {
    add('ZERO_SPEED', 'error', '배속은 0일 수 없습니다.', { field: 'speed', value: speed });
  } else {
    speedValid = true;
  }

  let endSpeed = speed;
  let endSpeedValid = speedValid;
  if (interpolationRaw === 'linear') {
    if (raw.endSpeed === undefined || raw.endSpeed === null) {
      endSpeed = null;
      endSpeedValid = false;
      add('MISSING_END_SPEED', 'error', 'linear 보간에는 endSpeed가 필요합니다.', {
        field: 'endSpeed',
      });
    } else if (!isFiniteNumber(raw.endSpeed)) {
      endSpeed = null;
      endSpeedValid = false;
      add('INVALID_SPEED', 'error', 'endSpeed가 유한한 숫자가 아닙니다.', {
        field: 'endSpeed',
        value: jsonSafeValue(raw.endSpeed),
      });
    } else {
      endSpeed = raw.endSpeed;
      endSpeedValid = false;
      if (endSpeed < 0) {
        add('NEGATIVE_SPEED', 'error', '음수 배속(역재생)은 지원하지 않습니다.', {
          field: 'endSpeed',
          value: endSpeed,
        });
      } else if (endSpeed === 0) {
        add('ZERO_SPEED', 'error', '배속은 0일 수 없습니다.', {
          field: 'endSpeed',
          value: endSpeed,
        });
      } else {
        endSpeedValid = true;
      }
    }
  }

  const checkRange = (value, field) => {
    if (value < policy.minSpeed - EPS || value > policy.maxSpeed + EPS) {
      add(
        'SPEED_OUT_OF_RANGE',
        'warning',
        `배속 ${value}이(가) 정책 범위 [${policy.minSpeed}, ${policy.maxSpeed}]를 벗어났습니다.`,
        { field, value, minSpeed: policy.minSpeed, maxSpeed: policy.maxSpeed },
      );
    }
  };

  if (speedValid) checkRange(speed, 'speed');
  if (interpolationRaw === 'linear' && endSpeedValid) checkRange(endSpeed, 'endSpeed');

  let rampSlope = null;
  if (rangeValid && interpolationValid && speedValid && endSpeedValid) {
    const duration = sourceEnd - sourceStart;
    if (interpolationRaw === 'linear') {
      const delta = endSpeed - speed;
      rampSlope = delta / duration;
      if (Math.abs(rampSlope) > policy.maxRampSlope + EPS) {
        add(
          'EXCESSIVE_RAMP_SLOPE',
          'warning',
          `램프 기울기 |${rampSlope}|가 정책 상한 ${policy.maxRampSlope}을 초과했습니다.`,
          {
            slope: rampSlope,
            absSlope: Math.abs(rampSlope),
            maxRampSlope: policy.maxRampSlope,
            sourceDuration: duration,
            speed,
            endSpeed,
          },
        );
      }
    } else {
      rampSlope = 0;
    }
  }

  let computable =
    rangeValid && interpolationValid && speedValid && (interpolationRaw === 'constant' || endSpeedValid);
  let editedDuration = null;
  if (computable) {
    const computed = computeEditedDuration({
      sourceStart,
      sourceEnd,
      speed,
      endSpeed: interpolationRaw === 'linear' ? endSpeed : speed,
      interpolation: interpolationRaw,
    });
    if (Number.isFinite(computed) && computed > 0) {
      editedDuration = computed;
    } else {
      computable = false;
      add('NUMERIC_ERROR', 'error', '편집 길이 계산 결과가 유효하지 않습니다.', {
        computed: Number.isFinite(computed) ? computed : null,
      });
    }
  }

  if (computable) {
    const frameDuration = 1 / fps;
    if (editedDuration < frameDuration - EPS) {
      add('SUBFRAME_SEGMENT', 'warning', '구간의 편집 길이가 1프레임 미만입니다.', {
        editedDuration,
        frameDuration,
        fps,
      });
    }
  }

  return {
    segment: {
      index,
      id,
      sourceStart,
      sourceEnd,
      sourceDuration: rangeValid ? sourceEnd - sourceStart : null,
      speed,
      endSpeed: isFiniteNumber(endSpeed) ? endSpeed : null,
      interpolation,
      rampSlope,
      computable,
      editedStart: null,
      editedEnd: null,
      editedDuration,
      frameStart: null,
      frameEnd: null,
      startAlignmentErrorFrames: null,
      endAlignmentErrorFrames: null,
      alignmentErrorFrames: null,
      alignmentErrorSeconds: null,
    },
    diagnostics,
  };
}

function frameAlignmentError(time, fps) {
  const frameFloat = time * fps;
  const nearestFrame = Math.round(frameFloat);
  const errorFrames = Math.abs(frameFloat - nearestFrame);
  return {
    frame: nearestFrame,
    errorFrames,
    errorSeconds: errorFrames / fps,
  };
}

/**
 * 속도 구간 배열과 정책을 검사해 타임리맵 계획(JSON 직렬화 가능)을 만든다.
 *
 * @param {{
 *   sourceDuration:number,
 *   fps:number,
 *   policy?: {minSpeed?:number, maxSpeed?:number, frameAlign?:boolean, maxRampSlope?:number, frameToleranceFrames?:number},
 *   segments: Array<{id?:string, sourceStart:number, sourceEnd:number, speed:number, endSpeed?:number, interpolation?:'constant'|'linear'}>
 * }} input
 */
export function buildTimemapPlan(input) {
  const { sourceDuration, fps, policy } = validateTopLevel(input);
  const rawSegments = input.segments;
  const diagnostics = [];

  if (rawSegments.length === 0) {
    diagnostics.push({
      code: 'EMPTY_PLAN',
      severity: 'warning',
      message: '속도 구간이 비어 있습니다.',
    });
  }

  let unsorted = false;
  for (let i = 0; i < rawSegments.length - 1; i += 1) {
    const current = rawSegments[i];
    const next = rawSegments[i + 1];
    if (
      isPlainObject(current) &&
      isPlainObject(next) &&
      isFiniteNumber(current.sourceStart) &&
      isFiniteNumber(next.sourceStart) &&
      current.sourceStart > next.sourceStart + EPS
    ) {
      unsorted = true;
      break;
    }
  }
  if (unsorted) {
    diagnostics.push({
      code: 'UNSORTED_SEGMENTS',
      severity: 'warning',
      message: '입력 구간이 원본 시작 시각 기준으로 정렬되어 있지 않아 정렬 후 검사했습니다.',
    });
  }

  const normalized = Array.from(rawSegments, (raw, index) =>
    normalizeSegment(raw, index, policy, sourceDuration, fps),
  );
  for (const item of normalized) {
    diagnostics.push(...item.diagnostics);
  }

  const segments = normalized.map((item) => item.segment);
  const sorted = [...segments].sort((a, b) => {
    const aFinite = isFiniteNumber(a.sourceStart);
    const bFinite = isFiniteNumber(b.sourceStart);
    if (aFinite && bFinite) {
      return a.sourceStart - b.sourceStart || a.index - b.index;
    }
    if (aFinite) return -1;
    if (bFinite) return 1;
    return a.index - b.index;
  });

  // 편집 타임라인 누적 배치 (계산 가능한 구간만)
  let cursor = 0;
  let computableSegmentCount = 0;
  let totalComputableSourceDuration = 0;
  for (const segment of sorted) {
    if (!segment.computable) continue;
    segment.editedStart = cursor;
    segment.editedEnd = cursor + segment.editedDuration;
    cursor = segment.editedEnd;
    computableSegmentCount += 1;
    totalComputableSourceDuration += segment.sourceDuration;
  }
  const totalEditedDuration = cursor;

  // 겹침/빈틈 검사: 유효한 원본 범위를 가진 구간(배속 유효성과 무관) 기준
  const ranged = sorted.filter(
    (segment) =>
      isFiniteNumber(segment.sourceStart) &&
      isFiniteNumber(segment.sourceEnd) &&
      segment.sourceEnd > segment.sourceStart,
  );
  let maxEnd = -Infinity;
  let maxOwner = null;
  for (const segment of ranged) {
    if (maxOwner !== null) {
      if (segment.sourceStart < maxEnd - EPS) {
        const overlapEnd = Math.min(maxEnd, segment.sourceEnd);
        if (overlapEnd > segment.sourceStart + EPS) {
          diagnostics.push({
            code: 'OVERLAP',
            severity: 'error',
            message: `구간 #${maxOwner.index}(${maxOwner.id})와 구간 #${segment.index}(${segment.id})가 ${overlapEnd - segment.sourceStart}s 겹칩니다.`,
            segmentIndex: segment.index,
            segmentId: segment.id,
            details: {
              previousSegmentIndex: maxOwner.index,
              previousSegmentId: maxOwner.id,
              overlapStart: segment.sourceStart,
              overlapEnd,
              duration: overlapEnd - segment.sourceStart,
            },
          });
        }
      } else if (segment.sourceStart > maxEnd + EPS) {
        diagnostics.push({
          code: 'GAP',
          severity: 'warning',
          message: `원본 구간 ${maxEnd}s ~ ${segment.sourceStart}s에 빈틈이 있습니다.`,
          segmentIndex: segment.index,
          segmentId: segment.id,
          details: {
            kind: 'internal',
            from: maxEnd,
            to: segment.sourceStart,
            duration: segment.sourceStart - maxEnd,
            previousSegmentIndex: maxOwner.index,
            previousSegmentId: maxOwner.id,
          },
        });
      }
    }
    if (segment.sourceEnd > maxEnd) {
      maxEnd = segment.sourceEnd;
      maxOwner = segment;
    }
  }
  if (ranged.length > 0) {
    const first = ranged[0];
    const leadEnd = Math.min(first.sourceStart, sourceDuration);
    if (leadEnd > EPS) {
      diagnostics.push({
        code: 'GAP',
        severity: 'warning',
        message: `원본 구간 0s ~ ${leadEnd}s에 빈틈이 있습니다.`,
        segmentIndex: first.index,
        segmentId: first.id,
        details: { kind: 'leading', from: 0, to: leadEnd, duration: leadEnd },
      });
    }
    const trailStart = Math.max(maxEnd, 0);
    if (sourceDuration - trailStart > EPS) {
      const last = ranged[ranged.length - 1];
      diagnostics.push({
        code: 'GAP',
        severity: 'warning',
        message: `원본 구간 ${trailStart}s ~ ${sourceDuration}s에 빈틈이 있습니다.`,
        segmentIndex: last.index,
        segmentId: last.id,
        details: {
          kind: 'trailing',
          from: trailStart,
          to: sourceDuration,
          duration: sourceDuration - trailStart,
        },
      });
    }
  }

  // 프레임 경계 정렬 오차
  let maxErrorFrames = 0;
  let maxErrorSeconds = 0;
  for (const segment of sorted) {
    if (!segment.computable) continue;
    const startAlign = frameAlignmentError(segment.editedStart, fps);
    const endAlign = frameAlignmentError(segment.editedEnd, fps);
    segment.frameStart = startAlign.frame;
    segment.frameEnd = endAlign.frame;
    segment.startAlignmentErrorFrames = startAlign.errorFrames;
    segment.endAlignmentErrorFrames = endAlign.errorFrames;
    segment.alignmentErrorFrames = Math.max(startAlign.errorFrames, endAlign.errorFrames);
    segment.alignmentErrorSeconds = segment.alignmentErrorFrames / fps;

    if (startAlign.errorFrames > maxErrorFrames) {
      maxErrorFrames = startAlign.errorFrames;
      maxErrorSeconds = startAlign.errorSeconds;
    }
    if (endAlign.errorFrames > maxErrorFrames) {
      maxErrorFrames = endAlign.errorFrames;
      maxErrorSeconds = endAlign.errorSeconds;
    }

    if (
      policy.frameAlign &&
      segment.alignmentErrorFrames > policy.frameToleranceFrames + 1e-12
    ) {
      diagnostics.push({
        code: 'FRAME_ALIGNMENT',
        severity: 'warning',
        message: `구간 #${segment.index}(${segment.id})의 편집 경계가 프레임 격자와 ${segment.alignmentErrorFrames.toFixed(6)}프레임 어긋납니다.`,
        segmentIndex: segment.index,
        segmentId: segment.id,
        details: {
          editedStart: segment.editedStart,
          editedEnd: segment.editedEnd,
          startAlignmentErrorFrames: startAlign.errorFrames,
          endAlignmentErrorFrames: endAlign.errorFrames,
          toleranceFrames: policy.frameToleranceFrames,
        },
      });
    }
  }

  const errorCount = diagnostics.filter((item) => item.severity === 'error').length;
  const warningCount = diagnostics.filter((item) => item.severity === 'warning').length;

  return {
    schemaVersion: SCHEMA_VERSION,
    valid: errorCount === 0,
    input: {
      sourceDuration,
      fps,
      policy: { ...policy },
    },
    segments: sorted,
    totalEditedDuration,
    totalComputableSourceDuration,
    frameAlignment: {
      fps,
      frameDuration: 1 / fps,
      maxErrorFrames,
      maxErrorSeconds,
    },
    diagnostics,
    summary: {
      segmentCount: sorted.length,
      computableSegmentCount,
      errorCount,
      warningCount,
      totalEditedDuration,
      totalComputableSourceDuration,
      maxFrameAlignmentErrorFrames: maxErrorFrames,
      maxFrameAlignmentErrorSeconds: maxErrorSeconds,
    },
  };
}

/**
 * 계획에서 원본↔편집 시각 매핑 함수 쌍을 만든다.
 * 매핑 불가(구간 없음, 빈틈, 범위 밖)는 null을 반환한다.
 *
 * @param {ReturnType<typeof buildTimemapPlan>} plan
 * @returns {{sourceToEdited:(sourceTime:number)=>number|null, editedToSource:(editedTime:number)=>number|null}}
 */
export function createTimeMap(plan) {
  if (!isPlainObject(plan) || !Array.isArray(plan.segments)) {
    throw new TypeError('plan.segments 배열이 필요합니다.');
  }
  const segments = plan.segments
    .filter(
      (segment) =>
        isPlainObject(segment) &&
        segment.computable === true &&
        isFiniteNumber(segment.sourceStart) &&
        isFiniteNumber(segment.sourceEnd) &&
        isFiniteNumber(segment.speed) &&
        isFiniteNumber(segment.endSpeed) &&
        isFiniteNumber(segment.editedStart) &&
        isFiniteNumber(segment.editedEnd) &&
        isFiniteNumber(segment.editedDuration) &&
        segment.editedDuration > 0,
    )
    .map((segment) => ({ ...segment }));

  const bySource = [...segments].sort(
    (a, b) => a.sourceStart - b.sourceStart || a.index - b.index,
  );
  const byEdited = [...segments].sort(
    (a, b) => a.editedStart - b.editedStart || a.index - b.index,
  );
  const totalEdited = byEdited.length > 0 ? byEdited[byEdited.length - 1].editedEnd : 0;

  function sourceToEdited(sourceTime) {
    if (!isFiniteNumber(sourceTime)) return null;
    for (const segment of bySource) {
      if (
        sourceTime < segment.sourceStart - EPS ||
        sourceTime > segment.sourceEnd + EPS
      ) {
        continue;
      }
      const clamped = Math.min(
        Math.max(sourceTime, segment.sourceStart),
        segment.sourceEnd,
      );
      const offset = integrateOffset(segment, clamped - segment.sourceStart);
      return segment.editedStart + Math.min(Math.max(offset, 0), segment.editedDuration);
    }
    return null;
  }

  function editedToSource(editedTime) {
    if (!isFiniteNumber(editedTime) || byEdited.length === 0) return null;
    if (editedTime < -EPS || editedTime > totalEdited + EPS) return null;
    const clamped = Math.min(Math.max(editedTime, 0), totalEdited);
    for (let i = 0; i < byEdited.length; i += 1) {
      const segment = byEdited[i];
      const isLast = i === byEdited.length - 1;
      if (clamped < segment.editedStart - EPS) return null;
      if (clamped < segment.editedEnd - EPS || (isLast && clamped <= segment.editedEnd + EPS)) {
        const offset = Math.min(
          Math.max(clamped - segment.editedStart, 0),
          segment.editedDuration,
        );
        return segment.sourceStart + invertOffset(segment, offset);
      }
    }
    return byEdited[byEdited.length - 1].sourceEnd;
  }

  return { sourceToEdited, editedToSource };
}
