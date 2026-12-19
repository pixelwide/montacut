import { makeFinding } from "./reason-codes.mjs";
import { compareId } from "./constants.mjs";

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function isStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

export function validateInput(input) {
  const findings = [];

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    findings.push(makeFinding("ERR_INPUT", "입력이 객체가 아닙니다."));
    return { ok: false, findings };
  }

  const { clips, target, locks, proposals } = input;
  const clipIds = new Set();
  let clipsValid = true;

  if (proposals !== undefined && !Array.isArray(proposals)) {
    findings.push(makeFinding("ERR_INPUT", "proposals가 배열이 아닙니다."));
  }

  if (!Array.isArray(clips) || clips.length === 0) {
    findings.push(makeFinding("ERR_INPUT", "clips 배열이 비어 있습니다."));
    clipsValid = false;
  } else {
    for (const clip of clips) {
      if (!clip || typeof clip !== "object") {
        findings.push(makeFinding("ERR_INPUT", "클립 항목이 객체가 아닙니다."));
        clipsValid = false;
        continue;
      }
      if (typeof clip.id !== "string" || clip.id.trim() === "") {
        findings.push(makeFinding("ERR_INPUT", "클립 ID가 비어 있습니다."));
        clipsValid = false;
      } else if (clipIds.has(clip.id)) {
        findings.push(makeFinding("ERR_CLIP_ID_DUPLICATE", clip.id));
      } else {
        clipIds.add(clip.id);
      }

      if (
        !isFiniteNumber(clip.startMs) ||
        !isFiniteNumber(clip.endMs) ||
        clip.startMs < 0 ||
        clip.endMs <= clip.startMs
      ) {
        findings.push(makeFinding("ERR_CLIP_INTERVAL", clip.id ?? "(id 없음)"));
      }

      if (!isFiniteNumber(clip.quality) || clip.quality < 0 || clip.quality > 1) {
        findings.push(makeFinding("ERR_CLIP_QUALITY", clip.id ?? "(id 없음)"));
      }

      if (
        !isStringArray(clip.tags) ||
        !isStringArray(clip.people) ||
        typeof clip.place !== "string"
      ) {
        findings.push(makeFinding("ERR_CLIP_SHAPE", clip.id ?? "(id 없음)"));
      }
    }
  }

  let targetDurationMs = null;
  if (!target || typeof target !== "object") {
    findings.push(makeFinding("ERR_TARGET_INVALID", "target이 없습니다."));
  } else {
    if (!isFiniteNumber(target.targetDurationMs) || target.targetDurationMs <= 0) {
      findings.push(makeFinding("ERR_TARGET_INVALID", "targetDurationMs가 양수가 아닙니다."));
    } else {
      targetDurationMs = target.targetDurationMs;
    }

    if (!Array.isArray(target.segments) || target.segments.length === 0) {
      findings.push(makeFinding("ERR_TARGET_INVALID", "segments가 비어 있습니다."));
    } else {
      const segmentIds = new Set();
      for (const segment of target.segments) {
        if (!segment || typeof segment !== "object") {
          findings.push(makeFinding("ERR_TARGET_INVALID", "구간 항목이 객체가 아닙니다."));
          continue;
        }
        if (typeof segment.id !== "string" || segment.id.trim() === "") {
          findings.push(makeFinding("ERR_TARGET_INVALID", "구간 ID가 비어 있습니다."));
        } else if (segmentIds.has(segment.id)) {
          findings.push(makeFinding("ERR_TARGET_INVALID", `구간 ID 중복: ${segment.id}`));
        } else {
          segmentIds.add(segment.id);
        }
        if (!isStringArray(segment.requiredTags)) {
          findings.push(makeFinding("ERR_TARGET_INVALID", `구간 요구 태그 형식 오류: ${segment.id ?? "(id 없음)"}`));
        }
        if (
          segment.desiredDurationMs !== undefined &&
          (!isFiniteNumber(segment.desiredDurationMs) || segment.desiredDurationMs <= 0)
        ) {
          findings.push(makeFinding("ERR_TARGET_INVALID", `구간 희망 길이 오류: ${segment.id ?? "(id 없음)"}`));
        }
      }
    }
  }

  if (locks !== undefined && !Array.isArray(locks)) {
    findings.push(makeFinding("ERR_LOCK_INVALID", "locks가 배열이 아닙니다."));
  } else if (Array.isArray(locks)) {
    const lockIds = new Set();
    const validLocks = [];
    for (const lock of locks) {
      if (!lock || typeof lock !== "object") {
        findings.push(makeFinding("ERR_LOCK_INVALID", "잠금 항목이 객체가 아닙니다."));
        continue;
      }
      let valid = true;
      if (typeof lock.id !== "string" || lock.id.trim() === "") {
        findings.push(makeFinding("ERR_LOCK_INVALID", "잠금 ID가 비어 있습니다."));
        valid = false;
      } else if (lockIds.has(lock.id)) {
        findings.push(makeFinding("ERR_LOCK_INVALID", `잠금 ID 중복: ${lock.id}`));
        valid = false;
      } else {
        lockIds.add(lock.id);
      }

      if (typeof lock.clipId !== "string" || lock.clipId.trim() === "") {
        findings.push(makeFinding("ERR_LOCK_INVALID", `${lock.id ?? "(id 없음)"}: clipId가 비어 있습니다.`));
        valid = false;
      } else if (clipsValid && !clipIds.has(lock.clipId)) {
        findings.push(makeFinding("ERR_LOCK_INVALID", `${lock.id}: 존재하지 않는 클립 ${lock.clipId}`));
        valid = false;
      }

      if (typeof lock.reason !== "string" || lock.reason.trim() === "") {
        findings.push(makeFinding("ERR_LOCK_INVALID", `${lock.id ?? "(id 없음)"}: 잠금 사유가 비어 있습니다.`));
        valid = false;
      }

      if (
        !isFiniteNumber(lock.startMs) ||
        !isFiniteNumber(lock.endMs) ||
        lock.startMs < 0 ||
        lock.endMs <= lock.startMs
      ) {
        findings.push(makeFinding("ERR_LOCK_INVALID", `${lock.id ?? "(id 없음)"}: 구간 오류`));
        valid = false;
      } else if (
        targetDurationMs !== null &&
        (lock.startMs < 0 || lock.endMs > targetDurationMs)
      ) {
        findings.push(makeFinding("ERR_LOCK_INVALID", `${lock.id}: 목표 길이 범위를 벗어남`));
        valid = false;
      }

      if (valid) validLocks.push(lock);
    }

    const sorted = [...validLocks].sort(
      (a, b) => a.startMs - b.startMs || compareId(a.id, b.id)
    );
    for (let i = 1; i < sorted.length; i += 1) {
      if (overlaps(sorted[i - 1].startMs, sorted[i - 1].endMs, sorted[i].startMs, sorted[i].endMs)) {
        findings.push(
          makeFinding("ERR_LOCK_OVERLAP", `${sorted[i - 1].id} ↔ ${sorted[i].id}`)
        );
      }
    }
  }

  return { ok: !findings.some((finding) => finding.level === "error"), findings };
}
