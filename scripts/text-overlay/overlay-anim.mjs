// 몬타컷 텍스트 오버레이 애니메이션 타이밍 정합 검사기 (본체 통합 준비본).
// Python 원본 overlay_anim.py 의 판정 규칙·임계값을 그대로 옮기고,
// 모든 시간 계산은 BigInt 기반 Rational 로 정확히 수행한다.

import {
  Rational,
  ValueError,
  floorRational,
  ceilRational,
  roundHalfUp,
} from "./rational.mjs";

export { Rational, ValueError };

export const ANIMATION_KINDS = Object.freeze(["none", "fade", "slide", "typing"]);
export const ERROR = "error";
export const WARNING = "warning";

// 이슈 코드
export const INVALID_RANGE = "INVALID_RANGE";
export const INVALID_ANIMATION = "INVALID_ANIMATION";
export const TYPING_EXIT = "TYPING_EXIT";
export const OUTSIDE_CLIP = "OUTSIDE_CLIP";
export const ANIM_OVERFLOW = "ANIM_OVERFLOW";
export const MIN_DISPLAY = "MIN_DISPLAY";
export const DUPLICATE_ID = "DUPLICATE_ID";
export const Z_ORDER_CONFLICT = "Z_ORDER_CONFLICT";
export const FRAME_MISALIGNED = "FRAME_MISALIGNED";
export const FRAME_BOUNDARY_ESCAPE = "FRAME_BOUNDARY_ESCAPE";
export const FRAME_COLLAPSE = "FRAME_COLLAPSE";
export const FRAME_ANIM_OVERFLOW = "FRAME_ANIM_OVERFLOW";
export const FRAME_MIN_DISPLAY_BREACH = "FRAME_MIN_DISPLAY_BREACH";

export const DEFAULT_CONFIG = Object.freeze({
  fps: 30,
  defaultMinDisplayMs: 500,
  frameToleranceMs: new Rational(1n, 1000n),
});

const DEFAULT_ANIMATION = Object.freeze({ kind: "none", durationMs: 0 });
const ZERO = new Rational(0n, 1n);
const THOUSAND = new Rational(1000n, 1n);

function isObjectLike(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fmt(value) {
  return value.formatMs();
}

export function frameMs(fps) {
  const fpsR = Rational.from(fps, "fps");
  if (!fpsR.isPositive()) {
    throw new ValueError("fps must be > 0");
  }
  return THOUSAND.div(fpsR);
}

export function toFrames(ms, fps) {
  const msR = Rational.from(ms, "ms");
  const fpsR = Rational.from(fps, "fps");
  if (!fpsR.isPositive()) {
    throw new ValueError("fps must be > 0");
  }
  return msR.mul(fpsR).div(THOUSAND);
}

export function roundFrameIndex(ms, fps) {
  return Number(roundHalfUp(toFrames(ms, fps)));
}

export function snapMs(ms, fps, mode = "nearest") {
  const frames = toFrames(ms, fps);
  let idx;
  if (mode === "nearest") {
    idx = roundHalfUp(frames);
  } else if (mode === "floor") {
    idx = floorRational(frames);
  } else if (mode === "ceil") {
    idx = ceilRational(frames);
  } else {
    throw new ValueError("mode must be 'nearest', 'floor' or 'ceil'");
  }
  return new Rational(idx, 1n).mul(frameMs(fps));
}

export class Issue {
  constructor(code, severity, overlayId, message, relatedId = null) {
    this.code = code;
    this.severity = severity;
    this.overlayId = overlayId;
    this.message = message;
    this.relatedId = relatedId;
    Object.freeze(this);
  }

  toDict() {
    return {
      code: this.code,
      severity: this.severity,
      overlayId: this.overlayId,
      relatedId: this.relatedId,
      message: this.message,
    };
  }
}

export class Report {
  constructor(issues, fps, frameMsValue) {
    this.issues = issues;
    this.fps = fps;
    this.frameMs = frameMsValue;
  }

  get errors() {
    return this.issues.filter((issue) => issue.severity === ERROR);
  }

  get warnings() {
    return this.issues.filter((issue) => issue.severity === WARNING);
  }

  get ok() {
    return !this.issues.some((issue) => issue.severity === ERROR);
  }

  codes(severity) {
    return this.issues
      .filter((issue) => severity == null || issue.severity === severity)
      .map((issue) => issue.code);
  }

  toDict() {
    const errors = this.errors;
    const warnings = this.warnings;
    return {
      ok: errors.length === 0,
      fps: this.fps.toString(),
      frameMs: this.frameMs.toNumber(),
      issueCount: this.issues.length,
      errorCount: errors.length,
      warningCount: warnings.length,
      issues: this.issues.map((issue) => issue.toDict()),
    };
  }
}

function checkAnimation(anim, role, overlayId, issues) {
  if (!isObjectLike(anim)) {
    throw new ValueError(`${role} must be an Animation`);
  }
  const kind = anim.kind === undefined ? "none" : anim.kind;
  if (typeof kind !== "string") {
    throw new ValueError(`${role}.kind must be a string`);
  }
  const durationInput = anim.durationMs === undefined ? 0 : anim.durationMs;
  const duration = Rational.from(durationInput, `${role}.durationMs`);
  let valid = true;

  if (!ANIMATION_KINDS.includes(kind)) {
    issues.push(
      new Issue(
        INVALID_ANIMATION,
        ERROR,
        overlayId,
        `${role} kind '${kind}' is not supported ` +
          `(allowed: ${ANIMATION_KINDS.join(", ")})`,
      ),
    );
    valid = false;
  } else if (kind === "none") {
    if (!duration.isZero()) {
      issues.push(
        new Issue(
          INVALID_ANIMATION,
          ERROR,
          overlayId,
          `${role} kind 'none' must have durationMs 0, got ${fmt(duration)}`,
        ),
      );
      valid = false;
    }
  } else if (duration.lte(ZERO)) {
    issues.push(
      new Issue(
        INVALID_ANIMATION,
        ERROR,
        overlayId,
        `${role} kind '${kind}' must have durationMs > 0, ` +
          `got ${fmt(duration)}`,
      ),
    );
    valid = false;
  }

  if (kind === "typing" && role === "exit") {
    issues.push(
      new Issue(
        TYPING_EXIT,
        ERROR,
        overlayId,
        "typing animation is only supported for entrance, not exit",
      ),
    );
    valid = false;
  }

  return [duration.gte(ZERO) ? duration : ZERO, valid];
}

function frameAlignment(fields, fps, tolerance) {
  const bad = [];
  for (const [name, value] of fields) {
    const frames = value.mul(fps).div(THOUSAND);
    const nearest = roundHalfUp(frames);
    const diff = value
      .sub(new Rational(nearest, 1n).mul(THOUSAND).div(fps))
      .abs();
    if (diff.gt(tolerance)) {
      bad.push(name);
    }
  }
  return bad;
}

function compareStrings(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function checkOverlays(overlays, clip, config) {
  const cfg = config == null ? {} : config;
  if (!isObjectLike(cfg)) {
    throw new ValueError("config must be a CheckConfig");
  }
  if (!isObjectLike(clip)) {
    throw new ValueError("clip must be a Clip");
  }
  if (typeof clip.id !== "string" || clip.id.length === 0) {
    throw new ValueError("clip.id must be a non-empty string");
  }

  const fpsInput = cfg.fps === undefined ? DEFAULT_CONFIG.fps : cfg.fps;
  const fps = Rational.from(fpsInput, "fps");
  if (!fps.isPositive()) {
    throw new ValueError("fps must be > 0");
  }
  const fMs = THOUSAND.div(fps);

  const toleranceInput =
    cfg.frameToleranceMs === undefined
      ? DEFAULT_CONFIG.frameToleranceMs
      : cfg.frameToleranceMs;
  const tolerance = Rational.from(toleranceInput, "frame_tolerance_ms");
  if (tolerance.isNegative()) {
    throw new ValueError("frame_tolerance_ms must be >= 0");
  }

  const defaultMinInput =
    cfg.defaultMinDisplayMs === undefined
      ? DEFAULT_CONFIG.defaultMinDisplayMs
      : cfg.defaultMinDisplayMs;
  const defaultMin = Rational.from(
    defaultMinInput,
    "default_min_display_ms",
  );
  if (defaultMin.isNegative()) {
    throw new ValueError("default_min_display_ms must be >= 0");
  }

  if (!Array.isArray(overlays)) {
    throw new ValueError("overlays must be an array");
  }

  const issues = [];
  const clipStart = Rational.from(clip.startMs, "clip.start_ms");
  const clipEnd = Rational.from(clip.endMs, "clip.end_ms");
  const clipValid = clipEnd.gt(clipStart) && clipStart.gte(ZERO);
  if (!clipValid) {
    issues.push(
      new Issue(
        INVALID_RANGE,
        ERROR,
        null,
        `clip '${clip.id}' has invalid range ` +
          `[${fmt(clipStart)}, ${fmt(clipEnd)})`,
        clip.id,
      ),
    );
  }
  const sClipStart = snapMs(clipStart, fps);
  const sClipEnd = snapMs(clipEnd, fps);

  const seenIds = new Set();
  const intervals = [];

  for (const overlay of overlays) {
    if (!isObjectLike(overlay)) {
      throw new ValueError("overlays must contain Overlay instances");
    }
    if (typeof overlay.id !== "string" || overlay.id.length === 0) {
      throw new ValueError("overlay.id must be a non-empty string");
    }
    const zIndex = overlay.zIndex === undefined ? 0 : overlay.zIndex;
    if (
      typeof zIndex === "boolean" ||
      !(
        (typeof zIndex === "number" && Number.isInteger(zIndex)) ||
        typeof zIndex === "bigint"
      )
    ) {
      throw new ValueError(
        `overlay '${overlay.id}': z_index must be an int`,
      );
    }
    const zKey = typeof zIndex === "bigint" ? zIndex : BigInt(zIndex);

    let overlayMin;
    if (overlay.minDisplayMs !== undefined && overlay.minDisplayMs !== null) {
      overlayMin = Rational.from(
        overlay.minDisplayMs,
        `overlay '${overlay.id}'.min_display_ms`,
      );
      if (overlayMin.isNegative()) {
        throw new ValueError(
          `overlay '${overlay.id}': min_display_ms must be >= 0`,
        );
      }
    } else {
      overlayMin = defaultMin;
    }

    const oid = overlay.id;
    const start = Rational.from(overlay.startMs, `overlay '${oid}'.start_ms`);
    const end = Rational.from(overlay.endMs, `overlay '${oid}'.end_ms`);

    if (seenIds.has(oid)) {
      issues.push(
        new Issue(
          DUPLICATE_ID,
          ERROR,
          oid,
          `duplicate overlay id '${oid}'`,
        ),
      );
    }
    seenIds.add(oid);

    const rangeValid = end.gt(start) && start.gte(ZERO);
    if (!rangeValid) {
      issues.push(
        new Issue(
          INVALID_RANGE,
          ERROR,
          oid,
          `overlay range [${fmt(start)}, ${fmt(end)}) is invalid ` +
            "(requires 0 <= start < end)",
        ),
      );
    } else {
      intervals.push({ id: oid, zKey, zRaw: zIndex, start, end });
    }

    const entrance =
      overlay.entrance === undefined ? DEFAULT_ANIMATION : overlay.entrance;
    const exit =
      overlay.exit === undefined ? DEFAULT_ANIMATION : overlay.exit;
    const [ent, entOk] = checkAnimation(entrance, "entrance", oid, issues);
    const [ext, extOk] = checkAnimation(exit, "exit", oid, issues);
    const animValid = entOk && extOk;

    if (!rangeValid) continue;

    const visible = end.sub(start);

    if (clipValid && (start.lt(clipStart) || end.gt(clipEnd))) {
      issues.push(
        new Issue(
          OUTSIDE_CLIP,
          ERROR,
          oid,
          `overlay [${fmt(start)}, ${fmt(end)}) is outside clip ` +
            `'${clip.id}' [${fmt(clipStart)}, ${fmt(clipEnd)})`,
          clip.id,
        ),
      );
    }

    if (animValid && ent.add(ext).gt(visible)) {
      issues.push(
        new Issue(
          ANIM_OVERFLOW,
          ERROR,
          oid,
          `entrance+exit ${fmt(ent.add(ext))} exceeds visible ` +
            `${fmt(visible)}`,
        ),
      );
    }

    if (visible.lt(overlayMin)) {
      issues.push(
        new Issue(
          MIN_DISPLAY,
          ERROR,
          oid,
          `visible ${fmt(visible)} is shorter than minimum display ` +
            `${fmt(overlayMin)}`,
        ),
      );
    }

    const badFields = frameAlignment(
      [
        ["start_ms", start],
        ["end_ms", end],
        ["entrance.duration_ms", ent],
        ["exit.duration_ms", ext],
      ],
      fps,
      tolerance,
    );
    if (badFields.length > 0) {
      issues.push(
        new Issue(
          FRAME_MISALIGNED,
          WARNING,
          oid,
          `not aligned to frame grid: ${badFields.join(", ")}`,
        ),
      );
    }

    if (animValid) {
      const sStart = snapMs(start, fps);
      const sEnd = snapMs(end, fps);
      const sEnt = snapMs(ent, fps);
      const sExt = snapMs(ext, fps);

      if (
        clipValid &&
        (sStart.lt(sClipStart) || sEnd.gt(sClipEnd))
      ) {
        issues.push(
          new Issue(
            FRAME_BOUNDARY_ESCAPE,
            ERROR,
            oid,
            `frame-snapped overlay [${fmt(sStart)}, ${fmt(sEnd)}) ` +
              `escapes frame-snapped clip ` +
              `[${fmt(sClipStart)}, ${fmt(sClipEnd)})`,
            clip.id,
          ),
        );
      }

      const sVisible = sEnd.sub(sStart);
      if (sVisible.lte(ZERO)) {
        issues.push(
          new Issue(
            FRAME_COLLAPSE,
            ERROR,
            oid,
            `overlay collapses to ${fmt(sVisible)} after frame snapping`,
          ),
        );
      } else {
        if (sEnt.add(sExt).gt(sVisible)) {
          issues.push(
            new Issue(
              FRAME_ANIM_OVERFLOW,
              ERROR,
              oid,
              `frame-snapped entrance+exit ${fmt(sEnt.add(sExt))} ` +
                `exceeds snapped visible ${fmt(sVisible)}`,
            ),
          );
        }
        if (sVisible.lt(overlayMin)) {
          issues.push(
            new Issue(
              FRAME_MIN_DISPLAY_BREACH,
              ERROR,
              oid,
              `frame-snapped visible ${fmt(sVisible)} is shorter ` +
                `than minimum display ${fmt(overlayMin)}`,
            ),
          );
        }
      }
    }
  }

  for (let i = 0; i < intervals.length; i += 1) {
    const a = intervals[i];
    for (let j = i + 1; j < intervals.length; j += 1) {
      const b = intervals[j];
      if (a.zKey !== b.zKey) continue;
      const overlapStart = a.start.gt(b.start) ? a.start : b.start;
      const overlapEnd = a.end.lt(b.end) ? a.end : b.end;
      if (overlapStart.lt(overlapEnd)) {
        issues.push(
          new Issue(
            Z_ORDER_CONFLICT,
            ERROR,
            a.id,
            `overlay '${a.id}' and '${b.id}' overlap with same ` +
              `z_index ${a.zRaw}`,
            b.id,
          ),
        );
      }
    }
  }

  issues.sort(
    (a, b) =>
      compareStrings(a.overlayId ?? "", b.overlayId ?? "") ||
      compareStrings(a.code, b.code) ||
      compareStrings(a.relatedId ?? "", b.relatedId ?? "") ||
      compareStrings(a.message, b.message),
  );
  return new Report(issues, fps, fMs);
}
