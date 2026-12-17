import { makeFinding } from "./codes.mjs";

export const STATES = Object.freeze(["stopped", "playing", "shuttle"]);
export const SPEED_MIN = 0.25;
export const SPEED_MAX = 4;

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function normalizeZero(value) {
  return Object.is(value, -0) ? 0 : value;
}

export function validateTimeline(input, findings) {
  const info = { valid: false, totalFrames: null, fps: null, clips: [] };
  const timeline = input && typeof input === "object" ? input.timeline : undefined;

  if (!timeline || typeof timeline !== "object") {
    findings.push(makeFinding("TIMELINE_MISSING"));
    return info;
  }

  let ok = true;
  const totalFrames = timeline.totalFrames;
  if (!Number.isInteger(totalFrames) || totalFrames <= 0) {
    findings.push(
      makeFinding("TIMELINE_TOTAL_INVALID", { totalFrames })
    );
    ok = false;
  } else {
    info.totalFrames = totalFrames;
  }

  const fps = timeline.fps;
  if (!isFiniteNumber(fps) || fps <= 0) {
    findings.push(makeFinding("TIMELINE_FPS_INVALID", { fps }));
    ok = false;
  } else {
    info.fps = fps;
  }

  const rawClips = Array.isArray(timeline.clips) ? timeline.clips : [];
  const parsedClips = [];
  rawClips.forEach((clip, index) => {
    const fallbackId = `clip-${index + 1}`;
    const clipId = clip && typeof clip.id === "string" && clip.id.length > 0 ? clip.id : fallbackId;
    const start = clip ? clip.startFrame : undefined;
    const end = clip ? clip.endFrame : undefined;
    const numbersOk = isFiniteNumber(start) && isFiniteNumber(end);
    const intsOk = Number.isInteger(start) && Number.isInteger(end);
    const orderOk = numbersOk && start < end;
    const nonNegative = numbersOk && start >= 0;
    const withinTotal =
      info.totalFrames === null || !numbersOk ? true : end <= info.totalFrames;

    if (!numbersOk || !intsOk || !orderOk || !nonNegative || !withinTotal) {
      findings.push(
        makeFinding("CLIP_RANGE_INVALID", {
          clipId,
          startFrame: start ?? null,
          endFrame: end ?? null
        })
      );
      return;
    }

    parsedClips.push({ id: clipId, startFrame: start, endFrame: end, valid: true });
  });

  const sorted = [...parsedClips].sort((a, b) => a.startFrame - b.startFrame || a.endFrame - b.endFrame);
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].startFrame < sorted[i - 1].endFrame) {
      findings.push(
        makeFinding("CLIP_OVERLAP", {
          previousClipId: sorted[i - 1].id,
          currentClipId: sorted[i].id,
          overlapAt: sorted[i].startFrame
        })
      );
    }
  }

  info.clips = parsedClips;
  info.valid = ok;

  if (ok) {
    findings.push(
      makeFinding("TIMELINE_OK", {
        totalFrames: info.totalFrames,
        fps: info.fps,
        clipCount: parsedClips.length
      })
    );
  }

  return info;
}

export function validateRange(input, timelineInfo, findings) {
  const info = { valid: false, in: null, out: null };
  const range = input && typeof input === "object" ? input.range : undefined;

  if (!range || typeof range !== "object") {
    findings.push(makeFinding("RANGE_MISSING"));
    return info;
  }

  const rin = range.in;
  const rout = range.out;

  if (!isFiniteNumber(rin) || !isFiniteNumber(rout)) {
    findings.push(
      makeFinding("RANGE_INVALID_NUMBER", {
        in: rin ?? null,
        out: rout ?? null
      })
    );
    return info;
  }

  info.in = normalizeZero(rin);
  info.out = normalizeZero(rout);

  let ok = true;
  if (rin < 0) {
    findings.push(makeFinding("RANGE_IN_NEGATIVE", { in: rin }));
    ok = false;
  }
  if (rout < 0) {
    findings.push(makeFinding("RANGE_OUT_NEGATIVE", { out: rout }));
    ok = false;
  }
  if (timelineInfo.totalFrames !== null && rout > timelineInfo.totalFrames) {
    findings.push(
      makeFinding("RANGE_OUT_EXCEEDS_TOTAL", {
        out: rout,
        totalFrames: timelineInfo.totalFrames
      })
    );
    ok = false;
  }
  if (rin >= rout) {
    findings.push(makeFinding("RANGE_IN_GE_OUT", { in: rin, out: rout }));
    ok = false;
  }
  if (!Number.isInteger(rin) || !Number.isInteger(rout)) {
    findings.push(makeFinding("RANGE_NON_INTEGER", { in: rin, out: rout }));
  }

  info.valid = ok;
  if (ok) {
    findings.push(makeFinding("RANGE_OK", { in: info.in, out: info.out }));
  }
  return info;
}

export function validateLoop(input, timelineInfo, rangeInfo, findings) {
  const info = { enabled: false, valid: false, in: null, out: null };
  const loop = input && typeof input === "object" ? input.loop : undefined;

  if (!loop || typeof loop !== "object" || loop.enabled !== true) {
    findings.push(makeFinding("LOOP_DISABLED"));
    return info;
  }

  info.enabled = true;

  if (loop.in === undefined || loop.in === null || loop.out === undefined || loop.out === null) {
    findings.push(makeFinding("LOOP_RANGE_MISSING"));
    return info;
  }

  const lin = loop.in;
  const lout = loop.out;

  if (!isFiniteNumber(lin) || !isFiniteNumber(lout)) {
    findings.push(
      makeFinding("LOOP_RANGE_INVALID_NUMBER", {
        in: lin ?? null,
        out: lout ?? null
      })
    );
    return info;
  }

  info.in = normalizeZero(lin);
  info.out = normalizeZero(lout);

  let ok = true;
  if (lin < 0) {
    findings.push(makeFinding("LOOP_IN_NEGATIVE", { in: lin }));
    ok = false;
  }
  if (lout < 0) {
    findings.push(makeFinding("LOOP_OUT_NEGATIVE", { out: lout }));
    ok = false;
  }
  if (timelineInfo.totalFrames !== null && lout > timelineInfo.totalFrames) {
    findings.push(
      makeFinding("LOOP_OUT_EXCEEDS_TOTAL", {
        out: lout,
        totalFrames: timelineInfo.totalFrames
      })
    );
    ok = false;
  }
  if (lin >= lout) {
    findings.push(makeFinding("LOOP_LENGTH_ZERO", { in: lin, out: lout, length: lout - lin }));
    ok = false;
  }
  if (
    rangeInfo &&
    isFiniteNumber(rangeInfo.in) &&
    isFiniteNumber(rangeInfo.out) &&
    rangeInfo.in < rangeInfo.out &&
    (lin < rangeInfo.in || lout > rangeInfo.out)
  ) {
    findings.push(
      makeFinding("LOOP_OUTSIDE_INOUT", {
        loopIn: lin,
        loopOut: lout,
        rangeIn: rangeInfo.in,
        rangeOut: rangeInfo.out
      })
    );
    ok = false;
  }
  if (!Number.isInteger(lin) || !Number.isInteger(lout)) {
    findings.push(makeFinding("LOOP_NON_INTEGER", { in: lin, out: lout }));
  }

  info.valid = ok;
  if (ok) {
    findings.push(makeFinding("LOOP_OK", { in: info.in, out: info.out, length: info.out - info.in }));
  }
  return info;
}

export function validatePlayhead(input, timelineInfo, findings) {
  const info = { valid: false, frame: null };
  const playhead = input && typeof input === "object" ? input.playhead : undefined;

  if (!playhead || typeof playhead !== "object" || playhead.frame === undefined || playhead.frame === null) {
    findings.push(makeFinding("PLAYHEAD_MISSING"));
    return info;
  }

  const frame = playhead.frame;
  if (!isFiniteNumber(frame)) {
    findings.push(makeFinding("PLAYHEAD_INVALID", { frame: frame ?? null }));
    return info;
  }

  info.frame = normalizeZero(frame);

  let ok = true;
  if (frame < 0 || (timelineInfo.totalFrames !== null && frame > timelineInfo.totalFrames)) {
    findings.push(
      makeFinding("PLAYHEAD_OUT_OF_TOTAL", {
        frame,
        totalFrames: timelineInfo.totalFrames
      })
    );
    ok = false;
  }
  if (!Number.isInteger(frame)) {
    findings.push(makeFinding("PLAYHEAD_NOT_INTEGER", { frame }));
  }

  info.valid = ok;
  if (ok) {
    findings.push(makeFinding("PLAYHEAD_OK", { frame: info.frame }));
  }
  return info;
}

export function validateSpeed(input, findings) {
  const info = { valid: false, speed: null, direction: null };
  const speed = input && typeof input === "object" ? input.speed : undefined;

  if (speed === undefined || speed === null) {
    findings.push(makeFinding("SPEED_MISSING"));
    return info;
  }

  if (!isFiniteNumber(speed)) {
    findings.push(makeFinding("SPEED_INVALID", { speed: speed ?? null }));
    return info;
  }

  info.speed = normalizeZero(speed);
  info.direction = speed > 0 ? "forward" : speed < 0 ? "reverse" : null;

  if (speed === 0) {
    findings.push(makeFinding("SPEED_ZERO", { speed }));
    return info;
  }

  const magnitude = Math.abs(speed);
  if (magnitude < SPEED_MIN || magnitude > SPEED_MAX) {
    findings.push(
      makeFinding("SPEED_OUT_OF_RANGE", {
        speed,
        min: SPEED_MIN,
        max: SPEED_MAX
      })
    );
    return info;
  }

  info.valid = true;
  findings.push(
    makeFinding("SPEED_OK", {
      speed: info.speed,
      direction: info.direction,
      magnitude
    })
  );
  return info;
}

export function validateState(input, speedInfo, findings) {
  const info = { valid: false, current: null, requested: null, next: null };
  const state = input && typeof input === "object" ? input.state : undefined;

  if (!STATES.includes(state)) {
    findings.push(makeFinding("STATE_INVALID", { state: state ?? null }));
  } else {
    info.current = state;
    info.valid = true;
    findings.push(makeFinding("STATE_OK", { state }));
  }

  const shuttle = input && typeof input === "object" ? input.shuttle : undefined;
  const hasShuttleDirection =
    shuttle && typeof shuttle === "object" && (shuttle.direction === 1 || shuttle.direction === -1);

  if (state === "shuttle") {
    if (!hasShuttleDirection) {
      findings.push(
        makeFinding("SHUTTLE_DIRECTION_INVALID", {
          direction: shuttle && typeof shuttle === "object" ? shuttle.direction ?? null : null
        })
      );
      info.valid = false;
    } else if (speedInfo.speed !== null && speedInfo.speed !== 0) {
      const speedSign = Math.sign(speedInfo.speed);
      if (shuttle.direction !== speedSign) {
        findings.push(
          makeFinding("SHUTTLE_DIRECTION_CONFLICT", {
            direction: shuttle.direction,
            speed: speedInfo.speed
          })
        );
        info.valid = false;
      }
    }
  }

  const transition = input && typeof input === "object" ? input.transition : undefined;
  if (transition === undefined || transition === null) {
    info.next = info.current;
    return info;
  }

  const target = typeof transition === "object" ? transition.to : undefined;
  if (!STATES.includes(target)) {
    findings.push(makeFinding("TRANSITION_TARGET_INVALID", { target: target ?? null }));
    return info;
  }

  info.requested = target;

  if (target === state) {
    findings.push(makeFinding("TRANSITION_NOOP", { from: state, to: target }));
    info.next = target;
    return info;
  }

  let transitionOk = true;

  if (target === "playing" && !speedInfo.valid) {
    findings.push(
      makeFinding("TRANSITION_SPEED_REQUIRED", {
        from: state,
        to: target,
        speed: speedInfo.speed
      })
    );
    transitionOk = false;
  }

  if (target === "shuttle") {
    if (!hasShuttleDirection) {
      findings.push(
        makeFinding("TRANSITION_SHUTTLE_DIRECTION_REQUIRED", {
          from: state,
          to: target,
          direction: shuttle && typeof shuttle === "object" ? shuttle.direction ?? null : null
        })
      );
      transitionOk = false;
    } else if (speedInfo.valid && shuttle.direction !== Math.sign(speedInfo.speed)) {
      findings.push(
        makeFinding("SHUTTLE_DIRECTION_CONFLICT", {
          direction: shuttle.direction,
          speed: speedInfo.speed,
          context: "transition"
        })
      );
      transitionOk = false;
    }
  }

  if (transitionOk) {
    info.next = target;
    findings.push(makeFinding("TRANSITION_OK", { from: state, to: target }));
  }

  return info;
}
