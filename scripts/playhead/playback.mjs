// 루프 랩어라운드, 프레임 스냅, 다음 프레임/스텝 계산, 클립 경계 통과 이벤트 (순수 함수)

export const DEFAULT_SNAP_TOLERANCE_FRAMES = 0.25;

function normalizeZero(value) {
  return Object.is(value, -0) ? 0 : value;
}

/**
 * [loopIn, loopOut) 반개구간으로 위치를 감싼다.
 * 길이가 0 이하이면 원본을 그대로 반환한다.
 */
export function wrapFrame(frame, loopIn, loopOut) {
  const length = loopOut - loopIn;
  if (!(length > 0)) return frame;
  let offset = (frame - loopIn) % length;
  if (offset < 0) offset += length;
  return normalizeZero(loopIn + offset);
}

/**
 * 프레임 격자로 반올림하고 스냅 오차(반올림값 - 원본)를 계산한다.
 */
export function snapFrame(rawFrame) {
  const rounded = Math.round(rawFrame);
  const snapped = normalizeZero(rounded);
  return {
    snapped,
    errorFrames: snapped - rawFrame
  };
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * 재생 속도 기반 다음 프레임을 계산한다.
 * - 루프 on: [loopIn, loopOut)로 랩어라운드
 * - 루프 off: [rangeIn, rangeOut]로 클램프
 */
export function computeNextFrame(input, ctx) {
  const { timelineInfo, rangeInfo, loopInfo, speedInfo, playheadInfo } = ctx;
  const start = playheadInfo.frame;
  const speed = speedInfo.speed;

  const rawFrame = start + speed;
  const { snapped, errorFrames } = snapFrame(rawFrame);

  let finalFrame = snapped;
  let loopWrapped = false;
  let wrapDirection = null;
  let clamped = false;

  if (loopInfo.enabled) {
    const wrapped = wrapFrame(snapped, loopInfo.in, loopInfo.out);
    if (wrapped !== snapped) {
      loopWrapped = true;
      finalFrame = wrapped;
      wrapDirection = speed > 0 ? "forward" : "reverse";
    }
  } else {
    finalFrame = clamp(snapped, rangeInfo.in, rangeInfo.out);
    clamped = finalFrame !== snapped;
  }

  return {
    startFrame: start,
    speed,
    direction: speed > 0 ? "forward" : "reverse",
    rawFrame: normalizeZero(rawFrame),
    snappedFrame: snapped,
    finalFrame,
    snapErrorFrames: normalizeZero(errorFrames),
    snapErrorMs: normalizeZero((errorFrames / timelineInfo.fps) * 1000),
    snapToleranceFrames: ctx.snapTolerance ?? DEFAULT_SNAP_TOLERANCE_FRAMES,
    loopWrapped,
    wrapDirection,
    loopIn: loopInfo.enabled ? loopInfo.in : null,
    loopOut: loopInfo.enabled ? loopInfo.out : null,
    clamped,
    reachedBoundary: clamped
  };
}

/**
 * 프레임 스텝 요청을 계산한다.
 * 루프 on이면 루프 구간으로 랩, off이면 인/아웃 범위로 클램프.
 */
export function computeStep(input, ctx) {
  const { rangeInfo, loopInfo, playheadInfo } = ctx;
  const step = input && typeof input === "object" ? input.step : undefined;
  if (!step || typeof step !== "object") return null;

  const requestFrames = step.frames;
  if (!Number.isInteger(requestFrames)) {
    return { invalid: true, requestFrames: requestFrames ?? null };
  }

  const start = playheadInfo.frame;
  const rawFrame = start + requestFrames;
  const { snapped, errorFrames } = snapFrame(rawFrame);

  let finalFrame = snapped;
  let loopWrapped = false;
  let wrapDirection = null;
  let clamped = false;

  if (loopInfo.enabled) {
    const wrapped = wrapFrame(snapped, loopInfo.in, loopInfo.out);
    if (wrapped !== snapped) {
      loopWrapped = true;
      finalFrame = wrapped;
      wrapDirection = requestFrames > 0 ? "forward" : "reverse";
    }
  } else {
    finalFrame = clamp(snapped, rangeInfo.in, rangeInfo.out);
    clamped = finalFrame !== snapped;
  }

  return {
    requestFrames,
    startFrame: start,
    rawFrame: normalizeZero(rawFrame),
    snappedFrame: snapped,
    finalFrame,
    snapErrorFrames: normalizeZero(errorFrames),
    snapToleranceFrames: ctx.snapTolerance ?? DEFAULT_SNAP_TOLERANCE_FRAMES,
    loopWrapped,
    wrapDirection,
    loopIn: loopInfo.enabled ? loopInfo.in : null,
    loopOut: loopInfo.enabled ? loopInfo.out : null,
    clamped
  };
}

/**
 * 이동 경로(세그먼트)를 만든다.
 */
function buildMovementSegments(movement) {
  const segments = [];
  const start = movement.startFrame;
  const end = movement.finalFrame;

  if (movement.loopWrapped) {
    if (movement.wrapDirection === "forward") {
      segments.push({
        from: start,
        to: movement.loopOut,
        direction: "forward",
        includeFrom: false
      });
      segments.push({
        from: movement.loopIn,
        to: end,
        direction: "forward",
        includeFrom: true
      });
    } else {
      segments.push({
        from: start,
        to: movement.loopIn,
        direction: "reverse",
        includeFrom: false
      });
      segments.push({
        from: movement.loopOut,
        to: end,
        direction: "reverse",
        includeFrom: true
      });
    }
    return segments;
  }

  if (end > start) {
    segments.push({ from: start, to: end, direction: "forward", includeFrom: false });
  } else if (end < start) {
    segments.push({ from: start, to: end, direction: "reverse", includeFrom: false });
  }
  return segments;
}

/**
 * 구간 내 클립 경계(start/end)를 이동 경로가 통과한 이벤트를 수집한다.
 * - 전방 이동: (from, to] 경계 통과
 * - 후방 이동: [to, from) 경계 통과
 * - 랩어라운드 두 번째 세그먼트는 시작 경계 포함
 */
export function collectClipBoundaryEvents(clips, movement, span, source) {
  if (!movement || !Array.isArray(clips) || clips.length === 0) return [];

  const boundaries = [];
  for (const clip of clips) {
    if (!clip || clip.valid === false) continue;
    for (const edge of ["start", "end"]) {
      const frame = edge === "start" ? clip.startFrame : clip.endFrame;
      if (!Number.isFinite(frame)) continue;
      if (span && (frame < span.in || frame > span.out)) continue;
      boundaries.push({ frame, clipId: clip.id, edge });
    }
  }
  if (boundaries.length === 0) return [];

  const events = [];
  for (const seg of buildMovementSegments(movement)) {
    for (const boundary of boundaries) {
      let crossed = false;
      if (seg.direction === "forward") {
        crossed = seg.includeFrom
          ? boundary.frame >= seg.from && boundary.frame <= seg.to
          : boundary.frame > seg.from && boundary.frame <= seg.to;
      } else {
        crossed = seg.includeFrom
          ? boundary.frame <= seg.from && boundary.frame >= seg.to
          : boundary.frame < seg.from && boundary.frame >= seg.to;
      }
      if (crossed) {
        events.push({
          source,
          frame: boundary.frame,
          clipId: boundary.clipId,
          edge: boundary.edge,
          direction: seg.direction
        });
      }
    }
  }
  return events;
}
