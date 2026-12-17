import { makeFinding, statusOf, summarize } from "./codes.mjs";
import {
  validateTimeline,
  validateRange,
  validateLoop,
  validatePlayhead,
  validateSpeed,
  validateState
} from "./validate.mjs";
import {
  computeNextFrame,
  computeStep,
  collectClipBoundaryEvents,
  DEFAULT_SNAP_TOLERANCE_FRAMES
} from "./playback.mjs";

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function skipReasons(ctx) {
  const reasons = [];
  if (!ctx.timelineInfo.valid) reasons.push("timeline");
  if (!ctx.rangeInfo.valid) reasons.push("range");
  if (ctx.loopInfo.enabled && !ctx.loopInfo.valid) reasons.push("loop");
  if (!ctx.playheadInfo.valid) reasons.push("playhead");
  if (ctx.speedInfo && !ctx.speedInfo.valid) reasons.push("speed");
  return reasons;
}

/**
 * 합성 타임라인 입력을 검사해 판정 JSON을 반환한다.
 * @param {object} input 합성 입력
 * @param {{ snapTolerance?: number }} [options]
 */
export function checkTimeline(input, options = {}) {
  const snapTolerance =
    typeof options.snapTolerance === "number" && options.snapTolerance >= 0
      ? options.snapTolerance
      : DEFAULT_SNAP_TOLERANCE_FRAMES;

  const findings = [];
  const events = [];

  const timelineInfo = validateTimeline(input, findings);
  const rangeInfo = validateRange(input, timelineInfo, findings);
  const loopInfo = validateLoop(input, timelineInfo, rangeInfo, findings);
  const playheadInfo = validatePlayhead(input, timelineInfo, findings);
  const speedInfo = validateSpeed(input, findings);

  if (playheadInfo.valid) {
    if (
      rangeInfo.valid &&
      (playheadInfo.frame < rangeInfo.in || playheadInfo.frame > rangeInfo.out)
    ) {
      findings.push(
        makeFinding("PLAYHEAD_OUTSIDE_RANGE", {
          frame: playheadInfo.frame,
          rangeIn: rangeInfo.in,
          rangeOut: rangeInfo.out
        })
      );
    }
    if (
      loopInfo.enabled &&
      loopInfo.valid &&
      (playheadInfo.frame < loopInfo.in || playheadInfo.frame >= loopInfo.out)
    ) {
      findings.push(
        makeFinding("PLAYHEAD_OUTSIDE_LOOP", {
          frame: playheadInfo.frame,
          loopIn: loopInfo.in,
          loopOut: loopInfo.out
        })
      );
    }
  }

  const stateInfo = validateState(input, speedInfo, findings);
  const effectiveState = stateInfo.next ?? stateInfo.current;

  const ctx = {
    timelineInfo,
    rangeInfo,
    loopInfo,
    speedInfo,
    playheadInfo,
    snapTolerance
  };

  // --- 다음 프레임 계산 ---
  const wantsPlayback = effectiveState === "playing" || effectiveState === "shuttle";
  let nextFrame = null;
  if (wantsPlayback) {
    const reasons = skipReasons(ctx);
    if (reasons.length === 0) {
      nextFrame = computeNextFrame(input, ctx);

      if (nextFrame.loopWrapped) {
        const wrapCode = nextFrame.wrapDirection === "forward" ? "LOOP_WRAP_FORWARD" : "LOOP_WRAP_REVERSE";
        findings.push(
          makeFinding(wrapCode, {
            from: nextFrame.startFrame,
            rawFrame: nextFrame.rawFrame,
            snappedFrame: nextFrame.snappedFrame,
            finalFrame: nextFrame.finalFrame,
            loopIn: nextFrame.loopIn,
            loopOut: nextFrame.loopOut
          })
        );
        events.push({
          type: "loop-wrap",
          source: "speed",
          direction: nextFrame.wrapDirection,
          from: nextFrame.startFrame,
          to: nextFrame.finalFrame,
          rawFrame: nextFrame.rawFrame,
          loopIn: nextFrame.loopIn,
          loopOut: nextFrame.loopOut
        });
      }

      if (nextFrame.clamped) {
        findings.push(
          makeFinding("RANGE_BOUNDARY_CLAMPED", {
            from: nextFrame.startFrame,
            rawFrame: nextFrame.rawFrame,
            finalFrame: nextFrame.finalFrame,
            rangeIn: rangeInfo.in,
            rangeOut: rangeInfo.out
          })
        );
        events.push({
          type: "range-clamp",
          source: "speed",
          from: nextFrame.startFrame,
          to: nextFrame.finalFrame,
          rawFrame: nextFrame.rawFrame,
          rangeIn: rangeInfo.in,
          rangeOut: rangeInfo.out
        });
      }

      const snapAbs = Math.abs(nextFrame.snapErrorFrames);
      if (snapAbs > snapTolerance) {
        findings.push(
          makeFinding("FRAME_SNAP_DRIFT", {
            rawFrame: nextFrame.rawFrame,
            snappedFrame: nextFrame.snappedFrame,
            snapErrorFrames: nextFrame.snapErrorFrames,
            snapErrorMs: nextFrame.snapErrorMs,
            toleranceFrames: snapTolerance
          })
        );
      } else {
        findings.push(
          makeFinding("FRAME_SNAP_OK", {
            snapErrorFrames: nextFrame.snapErrorFrames,
            snapErrorMs: nextFrame.snapErrorMs,
            toleranceFrames: snapTolerance
          })
        );
      }

      findings.push(
        makeFinding("NEXT_FRAME_OK", {
          direction: nextFrame.direction,
          finalFrame: nextFrame.finalFrame,
          loopWrapped: nextFrame.loopWrapped,
          clamped: nextFrame.clamped
        })
      );
    } else {
      findings.push(makeFinding("NEXT_FRAME_SKIPPED", { reasons }));
    }
  }

  // --- 프레임 스텝 계산 ---
  const stepInput = isObject(input) ? input.step : undefined;
  let stepResult = null;
  if (stepInput !== undefined && stepInput !== null) {
    const reasons = skipReasons(ctx);
    if (reasons.length > 0) {
      findings.push(makeFinding("STEP_SKIPPED", { reasons }));
      stepResult = { skipped: true, reasons };
    } else {
      stepResult = computeStep(input, ctx);
      if (stepResult.invalid) {
        findings.push(
          makeFinding("STEP_INVALID", { requestFrames: stepResult.requestFrames })
        );
      } else {
        if (effectiveState === "playing") {
          findings.push(
            makeFinding("STEP_WHILE_PLAYING", {
              from: effectiveState,
              next: "stopped",
              requestFrames: stepResult.requestFrames
            })
          );
          stepResult.pausesPlayback = true;
        }

        if (stepResult.loopWrapped) {
          const wrapCode = stepResult.wrapDirection === "forward" ? "STEP_WRAP_FORWARD" : "STEP_WRAP_REVERSE";
          findings.push(
            makeFinding(wrapCode, {
              from: stepResult.startFrame,
              requestFrames: stepResult.requestFrames,
              finalFrame: stepResult.finalFrame,
              loopIn: stepResult.loopIn,
              loopOut: stepResult.loopOut
            })
          );
          events.push({
            type: "loop-wrap",
            source: "step",
            direction: stepResult.wrapDirection,
            from: stepResult.startFrame,
            to: stepResult.finalFrame,
            requestFrames: stepResult.requestFrames,
            loopIn: stepResult.loopIn,
            loopOut: stepResult.loopOut
          });
        }

        if (stepResult.clamped) {
          findings.push(
            makeFinding("STEP_CLAMPED", {
              from: stepResult.startFrame,
              requestFrames: stepResult.requestFrames,
              finalFrame: stepResult.finalFrame,
              rangeIn: rangeInfo.in,
              rangeOut: rangeInfo.out
            })
          );
          events.push({
            type: "range-clamp",
            source: "step",
            from: stepResult.startFrame,
            to: stepResult.finalFrame,
            requestFrames: stepResult.requestFrames,
            rangeIn: rangeInfo.in,
            rangeOut: rangeInfo.out
          });
        }

        if (Math.abs(stepResult.snapErrorFrames) > snapTolerance) {
          findings.push(
            makeFinding("STEP_SNAP_DRIFT", {
              rawFrame: stepResult.rawFrame,
              snappedFrame: stepResult.snappedFrame,
              snapErrorFrames: stepResult.snapErrorFrames,
              toleranceFrames: snapTolerance
            })
          );
        }

        findings.push(
          makeFinding("STEP_OK", {
            requestFrames: stepResult.requestFrames,
            finalFrame: stepResult.finalFrame,
            loopWrapped: stepResult.loopWrapped,
            clamped: stepResult.clamped
          })
        );
      }
    }
  }

  // --- 구간 내 클립 경계 통과 이벤트 ---
  const clips = timelineInfo.clips;
  const span =
    loopInfo.enabled && loopInfo.valid
      ? { in: loopInfo.in, out: loopInfo.out }
      : rangeInfo.valid
        ? { in: rangeInfo.in, out: rangeInfo.out }
        : null;

  if (clips.length > 0 && span) {
    const movements = [];
    if (nextFrame) {
      movements.push({
        source: "speed",
        movement: {
          startFrame: nextFrame.startFrame,
          finalFrame: nextFrame.finalFrame,
          loopWrapped: nextFrame.loopWrapped,
          wrapDirection: nextFrame.wrapDirection,
          loopIn: nextFrame.loopIn,
          loopOut: nextFrame.loopOut
        }
      });
    }
    if (stepResult && !stepResult.invalid && !stepResult.skipped) {
      movements.push({
        source: "step",
        movement: {
          startFrame: stepResult.startFrame,
          finalFrame: stepResult.finalFrame,
          loopWrapped: stepResult.loopWrapped,
          wrapDirection: stepResult.wrapDirection,
          loopIn: stepResult.loopIn,
          loopOut: stepResult.loopOut
        }
      });
    }

    let clipEventCount = 0;
    for (const item of movements) {
      const found = collectClipBoundaryEvents(clips, item.movement, span, item.source);
      for (const event of found) {
        events.push({ type: "clip-boundary", ...event });
        clipEventCount += 1;
      }
    }

    findings.push(
      makeFinding("CLIP_BOUNDARIES_CHECKED", {
        clipCount: clips.length,
        eventCount: clipEventCount
      })
    );
  }

  const summary = summarize(findings);
  const status = statusOf(findings);

  return {
    schemaVersion: "1.0",
    id: isObject(input) && typeof input.id === "string" ? input.id : null,
    title: isObject(input) && typeof input.title === "string" ? input.title : null,
    status,
    summary,
    findings,
    timeline: {
      totalFrames: timelineInfo.totalFrames,
      fps: timelineInfo.fps,
      clips: timelineInfo.clips.map((clip) => ({
        id: clip.id,
        startFrame: clip.startFrame,
        endFrame: clip.endFrame
      }))
    },
    range: { in: rangeInfo.in, out: rangeInfo.out, valid: rangeInfo.valid },
    loop: {
      enabled: loopInfo.enabled,
      in: loopInfo.in,
      out: loopInfo.out,
      valid: loopInfo.valid
    },
    playhead: { frame: playheadInfo.frame, valid: playheadInfo.valid },
    speed: {
      value: speedInfo.speed,
      direction: speedInfo.direction,
      valid: speedInfo.valid
    },
    computed: {
      direction: speedInfo.direction,
      nextFrame,
      step: stepResult,
      state: {
        current: stateInfo.current,
        requested: stateInfo.requested,
        next: stateInfo.next,
        changed:
          stateInfo.current !== null &&
          stateInfo.next !== null &&
          stateInfo.next !== stateInfo.current
      }
    },
    events
  };
}
