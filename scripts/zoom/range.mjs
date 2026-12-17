/**
 * 타임라인 줌·스크롤 가상화 범위 계산 순수 함수 모음.
 * 단위: 시간은 초, 위치/크기는 px, 줌은 px/초.
 */

export const EPS = 1e-9;
export const FRAME_EPS = 1e-7;
export const ANCHOR_TOLERANCE_PX = 1e-6;

export function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * 전체 콘텐츠가 뷰포트보다 짧을 때도 최대 스크롤은 0이다.
 */
export function maxScrollOffset(duration, zoom, width) {
  return Math.max(0, duration * zoom - width);
}

/**
 * 스크롤 오프셋을 [0, maxScroll]로 클램프한다.
 * clampKind: 'none' | 'negative' | 'end'
 */
export function clampScrollOffset(offset, duration, zoom, width) {
  const maxOffset = maxScrollOffset(duration, zoom, width);
  let effectiveOffset = offset;
  let clampKind = 'none';

  if (offset < 0) {
    effectiveOffset = 0;
    clampKind = 'negative';
  } else if (offset - maxOffset > EPS) {
    effectiveOffset = maxOffset;
    clampKind = 'end';
  } else if (offset > maxOffset) {
    // 부동소수점 오차 수준으로 살짝 넘은 경우 값만 맞추고 보정 경고는 내지 않는다.
    effectiveOffset = maxOffset;
  }

  return {
    requestedOffset: offset,
    effectiveOffset,
    maxOffset,
    clampKind,
  };
}

/**
 * 줌을 정책 범위 [minZoom, maxZoom]로 클램프한다.
 * clampKind: 'none' | 'min' | 'max'
 */
export function clampZoom(requestedZoom, minZoom, maxZoom) {
  let effectiveZoom = requestedZoom;
  let clampKind = 'none';

  if (requestedZoom < minZoom) {
    effectiveZoom = minZoom;
    clampKind = 'min';
  } else if (requestedZoom > maxZoom) {
    effectiveZoom = maxZoom;
    clampKind = 'max';
  }

  return { requestedZoom, effectiveZoom, clampKind };
}

/**
 * 스크롤 오프셋과 줌으로 보이는 시간 구간을 계산한다.
 * 결과 구간은 [0, duration]으로 잘라낸다.
 */
export function computeVisibleRange({ scrollOffset, width, zoom, duration }) {
  const rawStart = scrollOffset / zoom;
  const rawEnd = (scrollOffset + width) / zoom;
  const start = clamp(rawStart, 0, duration);
  const end = clamp(rawEnd, 0, duration);

  return {
    rawStart,
    rawEnd,
    start,
    end,
    clampedStart: rawStart < 0,
    clampedEnd: rawEnd > duration,
  };
}

/**
 * 보이는 구간에 오버스캔을 더해 실제 렌더 구간을 계산한다.
 */
export function computeRenderRange({ visibleStart, visibleEnd, overscanPx, zoom, duration }) {
  const overscanSec = overscanPx / zoom;
  const rawStart = visibleStart - overscanSec;
  const rawEnd = visibleEnd + overscanSec;
  const start = clamp(rawStart, 0, duration);
  const end = clamp(rawEnd, 0, duration);

  return {
    overscanSec,
    rawStart,
    rawEnd,
    start,
    end,
    clampedStart: rawStart < 0,
    clampedEnd: rawEnd > duration,
  };
}

/**
 * 시간 구간을 프레임 경계로 스냅한다.
 * 시작은 내림(floor), 끝은 올림(ceil). 시퀀스 마지막 유효 프레임을 넘지 않는다.
 */
export function snapRangeToFrames(startSec, endSec, fps, duration) {
  const totalFrames = Math.max(0, Math.floor(duration * fps + FRAME_EPS));
  const startFrame = Math.max(0, Math.floor(startSec * fps + FRAME_EPS));
  const rawEndFrame = Math.ceil(endSec * fps - FRAME_EPS);
  const endFrame = clamp(rawEndFrame, startFrame, totalFrames);

  let snappedStart = startFrame / fps;
  let snappedEnd = endFrame / fps;
  if (snappedStart > duration) snappedStart = duration;
  if (snappedEnd > duration) snappedEnd = duration;

  return {
    fps,
    totalFrames,
    startFrame,
    endFrame,
    snappedStart,
    snappedEnd,
    startAdjusted: Math.abs(snappedStart - startSec) > EPS,
    endAdjusted: Math.abs(snappedEnd - endSec) > EPS,
  };
}

/**
 * 플레이헤드의 화면 x 좌표를 유지하도록 줌 변경 후 스크롤 오프셋을 계산한다.
 * 스크롤 클램프가 발생하면 앵커 시간이 어긋나며 driftPx/driftSec로 보고된다.
 */
export function computeZoomAnchor({
  playheadSec,
  oldZoom,
  newZoom,
  oldScrollOffset,
  width,
  duration,
}) {
  const anchorScreenX = playheadSec * oldZoom - oldScrollOffset;
  const desiredOffset = playheadSec * newZoom - anchorScreenX;
  const scroll = clampScrollOffset(desiredOffset, duration, newZoom, width);
  const newScreenX = playheadSec * newZoom - scroll.effectiveOffset;
  const driftPx = newScreenX - anchorScreenX;
  const driftSec = driftPx / newZoom;
  const tolerance = ANCHOR_TOLERANCE_PX + 1e-9 * Math.abs(anchorScreenX);
  const preserved = Math.abs(driftPx) <= tolerance;

  return {
    oldZoom,
    newZoom,
    oldScrollOffset,
    anchorScreenX,
    desiredOffset,
    effectiveOffset: scroll.effectiveOffset,
    maxOffset: scroll.maxOffset,
    clampKind: scroll.clampKind,
    newScreenX,
    driftPx,
    driftSec,
    preserved,
  };
}
