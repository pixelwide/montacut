// 프레임 그리드 계산 유틸리티 (합성 메타데이터 전용, 외부 의존성 없음)

export const TIME_EPSILON = 1e-6;

export function roundTo(value, digits = 9) {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * 시간 t에서 가장 가까운 프레임 경계까지의 부호 있는 오차(초).
 * error = t - nearestFrameTime. 양수면 t가 다음 프레임보다 늦다.
 */
export function frameAlignmentError(time, fps) {
  if (!Number.isFinite(time) || !Number.isFinite(fps) || fps <= 0) {
    return { frame: null, frameTime: null, offset: null, absOffset: null };
  }
  const frame = Math.round(time * fps);
  const frameTime = frame / fps;
  const offset = time - frameTime;
  return {
    frame,
    frameTime,
    offset,
    absOffset: Math.abs(offset),
  };
}

export function isFrameAligned(time, fps, epsilon = TIME_EPSILON) {
  const err = frameAlignmentError(time, fps);
  return err.absOffset !== null && err.absOffset <= epsilon;
}

/** 시간을 프레임 그리드 아래로 내림(초). */
export function floorToFrame(time, fps) {
  if (!Number.isFinite(time) || !Number.isFinite(fps) || fps <= 0) return 0;
  return Math.floor(time * fps + 1e-9) / fps;
}

/**
 * 트랜지션 구간/길이의 프레임 정렬 오차를 요약한다.
 */
export function summarizeFrameAlignment({ start, end, duration, fps }) {
  const startErr = frameAlignmentError(start, fps);
  const endErr = frameAlignmentError(end, fps);
  const durationErr = frameAlignmentError(duration, fps);
  const maxAbsOffset = Math.max(
    startErr.absOffset ?? 0,
    endErr.absOffset ?? 0,
    durationErr.absOffset ?? 0,
  );
  return {
    fps,
    startOffset: roundTo(startErr.offset),
    endOffset: roundTo(endErr.offset),
    durationOffset: roundTo(durationErr.offset),
    maxAbsOffset: roundTo(maxAbsOffset),
    aligned: maxAbsOffset <= TIME_EPSILON,
  };
}
