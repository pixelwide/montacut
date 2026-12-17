// 입력 검증, 타임라인 정렬, 그룹 상태 계산.

import { CODES } from "./codes.mjs";

export const POLICY_VALUES = ["block", "include", "warn"];

/**
 * 입력 전체를 검증한다.
 * 오류가 하나라도 있으면 errors 배열에 담아 반환한다.
 */
export function validateInput(input) {
  const errors = [];
  const add = (code, message, extra = {}) => {
    errors.push({ severity: "error", code, message, ...extra });
  };

  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    add(CODES.ERR_INPUT_FORMAT, "입력은 JSON 객체여야 합니다.");
    return { errors, clips: [], operations: [], lockedPolicy: "block" };
  }

  const lockedPolicy = input.lockedPolicy === undefined ? "block" : input.lockedPolicy;
  if (!POLICY_VALUES.includes(lockedPolicy)) {
    add(
      CODES.ERR_LOCKED_POLICY,
      `잠금 정책은 block, include, warn 중 하나여야 합니다: ${String(lockedPolicy)}`,
      { lockedPolicy },
    );
  }

  const normalizedClips = [];
  const seenIds = new Set();
  const duplicateIds = new Set();

  if (!Array.isArray(input.clips)) {
    add(CODES.ERR_INPUT_FORMAT, "clips는 배열이어야 합니다.");
  } else {
    input.clips.forEach((clip, index) => {
      if (clip === null || typeof clip !== "object" || Array.isArray(clip)) {
        add(CODES.ERR_CLIP_FIELD, `clips[${index}]는 객체여야 합니다.`, { index });
        return;
      }

      const invalidFields = [];
      if (typeof clip.id !== "string" || clip.id.trim() === "") invalidFields.push("id");
      if (typeof clip.track !== "string" || clip.track.trim() === "") invalidFields.push("track");
      if (typeof clip.start !== "number" || !Number.isFinite(clip.start) || clip.start < 0) {
        invalidFields.push("start");
      }
      if (
        typeof clip.duration !== "number" ||
        !Number.isFinite(clip.duration) ||
        clip.duration <= 0
      ) {
        invalidFields.push("duration");
      }
      if (clip.locked !== undefined && typeof clip.locked !== "boolean") {
        invalidFields.push("locked");
      }
      if (
        clip.groupId !== undefined &&
        clip.groupId !== null &&
        (typeof clip.groupId !== "string" || clip.groupId.trim() === "")
      ) {
        invalidFields.push("groupId");
      }

      if (invalidFields.length > 0) {
        add(
          CODES.ERR_CLIP_FIELD,
          `clips[${index}] 필드가 올바르지 않습니다: ${invalidFields.join(", ")}`,
          { index, fields: invalidFields },
        );
      }

      if (typeof clip.id === "string" && clip.id.trim() !== "") {
        if (seenIds.has(clip.id)) duplicateIds.add(clip.id);
        else seenIds.add(clip.id);
      }

      if (invalidFields.length === 0) {
        normalizedClips.push({
          id: clip.id,
          track: clip.track,
          start: clip.start,
          duration: clip.duration,
          locked: clip.locked === undefined ? false : clip.locked,
          groupId:
            clip.groupId === undefined || clip.groupId === null ? null : clip.groupId,
        });
      }
    });

    if (duplicateIds.size > 0) {
      const ids = [...duplicateIds].sort();
      add(CODES.ERR_DUPLICATE_ID, `중복된 클립 id가 있습니다: ${ids.join(", ")}`, {
        duplicateIds: ids,
      });
    }
  }

  if (!Array.isArray(input.operations)) {
    add(CODES.ERR_INPUT_FORMAT, "operations는 배열이어야 합니다.");
  }

  return {
    errors,
    clips: normalizedClips,
    operations: Array.isArray(input.operations) ? input.operations : [],
    lockedPolicy,
  };
}

/**
 * 정규 타임라인 순서를 만든다.
 * 트랙 순서 = clips 배열에서 트랙이 처음 등장한 순서.
 * 트랙 내부 순서 = start 오름차순, 같으면 id 사전순.
 */
export function buildTimeline(clips) {
  const trackOrder = [];
  const trackIndex = new Map();
  for (const clip of clips) {
    if (!trackIndex.has(clip.track)) {
      trackIndex.set(clip.track, trackOrder.length);
      trackOrder.push(clip.track);
    }
  }

  const ordered = clips
    .map((clip) => ({
      ...clip,
      locked: clip.locked === true,
      groupId: clip.groupId ?? null,
    }))
    .sort((a, b) => {
      const ta = trackIndex.get(a.track);
      const tb = trackIndex.get(b.track);
      if (ta !== tb) return ta - tb;
      if (a.start !== b.start) return a.start - b.start;
      if (a.id < b.id) return -1;
      if (a.id > b.id) return 1;
      return 0;
    });

  const indexById = new Map(ordered.map((clip, index) => [clip.id, index]));
  const clipById = new Map(ordered.map((clip) => [clip.id, clip]));

  const tracks = new Map(trackOrder.map((track) => [track, []]));
  const groups = new Map();
  for (const clip of ordered) {
    tracks.get(clip.track).push(clip);
    if (clip.groupId !== null) {
      if (!groups.has(clip.groupId)) groups.set(clip.groupId, []);
      groups.get(clip.groupId).push(clip);
    }
  }

  return { ordered, indexById, clipById, trackOrder, tracks, groups };
}

export function orderSelection(timeline, selectionSet) {
  return timeline.ordered.filter((clip) => selectionSet.has(clip.id)).map((clip) => clip.id);
}

/**
 * 그룹별 선택 상태를 계산한다.
 * 전부: 그룹 내 모든 클립이 선택됨
 * 일부: 일부만 선택됨
 * 없음: 하나도 선택되지 않음
 */
export function computeGroupStates(timeline, selectionSet) {
  const out = {};
  const groupIds = [...timeline.groups.keys()].sort();
  for (const groupId of groupIds) {
    const clips = timeline.groups.get(groupId);
    const total = clips.length;
    const selected = clips.filter((clip) => selectionSet.has(clip.id)).length;
    const state = selected === total ? "전부" : selected === 0 ? "없음" : "일부";
    out[groupId] = { state, selected, total };
  }
  return out;
}
