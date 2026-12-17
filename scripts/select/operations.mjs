// 단일 연산 적용 로직.
// 각 연산은 이전 상태({ selection:Set, anchor:string|null })를 바꾸지 않고
// 다음 상태와 판정 사유(reasons), 메타 정보를 반환한다.

import { CODES, reason } from "./codes.mjs";

function unchanged(selection, anchor, reasons, meta = {}) {
  return {
    nextSelection: new Set(selection),
    nextAnchor: anchor,
    reasons,
    meta: { lockedExcluded: [], lockedIncluded: [], ...meta },
  };
}

function requireString(op, field, label, reasons) {
  const value = op[field];
  if (typeof value !== "string" || value.trim() === "") {
    reasons.push(
      reason("error", CODES.ERR_OP_FORMAT, `${label} 값(${field})이 필요합니다.`, { field }),
    );
    return null;
  }
  return value;
}

/**
 * 후보 클립들에 잠금 정책을 적용한다.
 * block: 잠긴 클립 제외 + 경고
 * warn: 잠긴 클립 포함 + 경고
 * include: 잠긴 클립 포함, 경고 없음
 */
function selectCandidates(candidateIds, timeline, lockedPolicy) {
  const clips = candidateIds.map((id) => timeline.clipById.get(id));
  const lockedIds = clips.filter((clip) => clip.locked).map((clip) => clip.id);
  const reasons = [];
  let selected;

  if (lockedPolicy === "block") {
    selected = clips.filter((clip) => !clip.locked).map((clip) => clip.id);
    if (lockedIds.length > 0) {
      reasons.push(
        reason(
          "warning",
          CODES.WARN_LOCKED_EXCLUDED,
          `잠긴 클립을 선택에서 제외했습니다: ${lockedIds.join(", ")}`,
          { lockedIds },
        ),
      );
    }
  } else if (lockedPolicy === "warn") {
    selected = clips.map((clip) => clip.id);
    if (lockedIds.length > 0) {
      reasons.push(
        reason(
          "warning",
          CODES.WARN_LOCKED_INCLUDED,
          `잠긴 클립을 선택에 포함했습니다: ${lockedIds.join(", ")}`,
          { lockedIds },
        ),
      );
    }
  } else {
    selected = clips.map((clip) => clip.id);
  }

  return {
    selected,
    lockedExcluded: lockedPolicy === "block" ? lockedIds : [],
    lockedIncluded: lockedPolicy === "warn" ? lockedIds : [],
    reasons,
  };
}

function applySingle(state, op, timeline, lockedPolicy) {
  const reasons = [];
  const id = requireString(op, "id", "클립 id", reasons);
  if (id === null) return unchanged(state.selection, state.anchor, reasons);

  if (!timeline.clipById.has(id)) {
    reasons.push(
      reason("error", CODES.ERR_UNKNOWN_CLIP, `존재하지 않는 클립 id입니다: ${id}`, {
        clipId: id,
      }),
    );
    return unchanged(state.selection, state.anchor, reasons);
  }

  const picked = selectCandidates([id], timeline, lockedPolicy);
  reasons.push(reason("pass", CODES.PASS_SINGLE, `클립 ${id}을(를) 단일 선택했습니다.`, { clipId: id }));
  reasons.push(...picked.reasons);

  return {
    nextSelection: new Set(picked.selected),
    nextAnchor: id,
    reasons,
    meta: {
      clipId: id,
      lockedExcluded: picked.lockedExcluded,
      lockedIncluded: picked.lockedIncluded,
    },
  };
}

function applyToggle(state, op, timeline, lockedPolicy) {
  const reasons = [];
  const id = requireString(op, "id", "클립 id", reasons);
  if (id === null) return unchanged(state.selection, state.anchor, reasons);

  if (!timeline.clipById.has(id)) {
    reasons.push(
      reason("error", CODES.ERR_UNKNOWN_CLIP, `존재하지 않는 클립 id입니다: ${id}`, {
        clipId: id,
      }),
    );
    return unchanged(state.selection, state.anchor, reasons);
  }

  if (state.selection.has(id)) {
    const next = new Set(state.selection);
    next.delete(id);
    reasons.push(
      reason("pass", CODES.PASS_TOGGLE_REMOVE, `선택된 클립 ${id}을(를) 선택 해제했습니다.`, {
        clipId: id,
      }),
    );
    return {
      nextSelection: next,
      nextAnchor: id,
      reasons,
      meta: { clipId: id, action: "remove", lockedExcluded: [], lockedIncluded: [] },
    };
  }

  const picked = selectCandidates([id], timeline, lockedPolicy);
  const next = new Set(state.selection);
  for (const selectedId of picked.selected) next.add(selectedId);

  reasons.push(
    reason("pass", CODES.PASS_TOGGLE_ADD, `클립 ${id}을(를) 선택에 추가했습니다.`, {
      clipId: id,
    }),
  );
  reasons.push(...picked.reasons);

  return {
    nextSelection: next,
    nextAnchor: id,
    reasons,
    meta: {
      clipId: id,
      action: picked.selected.length > 0 ? "add" : "blocked",
      lockedExcluded: picked.lockedExcluded,
      lockedIncluded: picked.lockedIncluded,
    },
  };
}

function applyRange(state, op, timeline, lockedPolicy) {
  const reasons = [];
  const targetId = requireString(op, "targetId", "대상 클립 id", reasons);
  if (targetId === null) return unchanged(state.selection, state.anchor, reasons);

  if (!timeline.clipById.has(targetId)) {
    reasons.push(
      reason("error", CODES.ERR_UNKNOWN_CLIP, `존재하지 않는 클립 id입니다: ${targetId}`, {
        clipId: targetId,
      }),
    );
    return unchanged(state.selection, state.anchor, reasons);
  }

  if (state.anchor === null) {
    reasons.push(
      reason("error", CODES.ERR_ANCHOR_MISSING, "범위 선택에 필요한 앵커가 없습니다.", {
        targetId,
      }),
    );
    return unchanged(state.selection, state.anchor, reasons);
  }

  if (!timeline.clipById.has(state.anchor)) {
    reasons.push(
      reason("error", CODES.ERR_UNKNOWN_CLIP, `존재하지 않는 앵커 클립 id입니다: ${state.anchor}`, {
        clipId: state.anchor,
      }),
    );
    return unchanged(state.selection, state.anchor, reasons);
  }

  const anchorClip = timeline.clipById.get(state.anchor);
  const targetClip = timeline.clipById.get(targetId);
  const anchorIndex = timeline.indexById.get(state.anchor);
  const targetIndex = timeline.indexById.get(targetId);
  const fromIndex = Math.min(anchorIndex, targetIndex);
  const toIndex = Math.max(anchorIndex, targetIndex);
  const candidateIds = timeline.ordered.slice(fromIndex, toIndex + 1).map((clip) => clip.id);
  const crossTrack = anchorClip.track !== targetClip.track;

  const picked = selectCandidates(candidateIds, timeline, lockedPolicy);

  reasons.push(
    reason(
      "pass",
      CODES.PASS_RANGE,
      `앵커 ${state.anchor}부터 대상 ${targetId}까지 ${candidateIds.length}개 클립 범위를 선택했습니다.`,
      { anchor: state.anchor, targetId },
    ),
  );
  if (crossTrack) {
    reasons.push(
      reason(
        "pass",
        CODES.PASS_RANGE_CROSS_TRACK,
        `트랙 경계를 넘어 범위를 선택했습니다: ${anchorClip.track} → ${targetClip.track}`,
        { anchorTrack: anchorClip.track, targetTrack: targetClip.track },
      ),
    );
  }
  reasons.push(...picked.reasons);

  return {
    nextSelection: new Set(picked.selected),
    // 범위 선택은 앵커를 유지한다.
    nextAnchor: state.anchor,
    reasons,
    meta: {
      range: {
        anchor: state.anchor,
        targetId,
        anchorTrack: anchorClip.track,
        targetTrack: targetClip.track,
        crossTrack,
        fromIndex,
        toIndex,
        candidateIds,
      },
      lockedExcluded: picked.lockedExcluded,
      lockedIncluded: picked.lockedIncluded,
    },
  };
}

function applySelectAll(state, op, timeline, lockedPolicy) {
  const candidateIds = timeline.ordered.map((clip) => clip.id);
  const picked = selectCandidates(candidateIds, timeline, lockedPolicy);
  const reasons = [
    reason("pass", CODES.PASS_SELECT_ALL, `전체 클립 ${candidateIds.length}개를 대상으로 선택했습니다.`),
    ...picked.reasons,
  ];

  return {
    nextSelection: new Set(picked.selected),
    // 전체 선택은 앵커를 유지한다.
    nextAnchor: state.anchor,
    reasons,
    meta: {
      lockedExcluded: picked.lockedExcluded,
      lockedIncluded: picked.lockedIncluded,
    },
  };
}

function applyClear(state) {
  const reasons = [reason("pass", CODES.PASS_CLEAR, "선택을 모두 해제했습니다.")];
  return {
    nextSelection: new Set(),
    nextAnchor: null,
    reasons,
    meta: { lockedExcluded: [], lockedIncluded: [] },
  };
}

function applyTrackAll(state, op, timeline, lockedPolicy) {
  const reasons = [];
  const track = requireString(op, "track", "트랙", reasons);
  if (track === null) return unchanged(state.selection, state.anchor, reasons);

  if (!timeline.tracks.has(track)) {
    reasons.push(
      reason("error", CODES.ERR_UNKNOWN_TRACK, `존재하지 않는 트랙입니다: ${track}`, { track }),
    );
    return unchanged(state.selection, state.anchor, reasons);
  }

  const candidateIds = timeline.tracks.get(track).map((clip) => clip.id);
  const picked = selectCandidates(candidateIds, timeline, lockedPolicy);
  const nextSelection = new Set(picked.selected);
  const firstSelected = timeline.ordered.find((clip) => nextSelection.has(clip.id));

  reasons.push(
    reason(
      "pass",
      CODES.PASS_TRACK_ALL,
      `트랙 ${track}의 클립 ${candidateIds.length}개를 대상으로 선택했습니다.`,
      { track },
    ),
  );
  reasons.push(...picked.reasons);

  return {
    nextSelection,
    nextAnchor: firstSelected ? firstSelected.id : null,
    reasons,
    meta: {
      track,
      lockedExcluded: picked.lockedExcluded,
      lockedIncluded: picked.lockedIncluded,
    },
  };
}

function applyGroupExpand(state, op, timeline, lockedPolicy) {
  const reasons = [];
  const groupId = requireString(op, "groupId", "그룹 id", reasons);
  if (groupId === null) return unchanged(state.selection, state.anchor, reasons);

  if (!timeline.groups.has(groupId)) {
    reasons.push(
      reason("error", CODES.ERR_UNKNOWN_GROUP, `존재하지 않는 그룹입니다: ${groupId}`, {
        groupId,
      }),
    );
    return unchanged(state.selection, state.anchor, reasons);
  }

  const groupClips = timeline.groups.get(groupId);
  const candidateIds = groupClips.map((clip) => clip.id);
  const picked = selectCandidates(candidateIds, timeline, lockedPolicy);
  const nextSelection = new Set(picked.selected);
  const selectedCount = picked.selected.length;
  const total = candidateIds.length;
  const groupState =
    selectedCount === total ? "전부" : selectedCount === 0 ? "없음" : "일부";
  const firstSelected = groupClips.find((clip) => nextSelection.has(clip.id));

  reasons.push(
    reason(
      "pass",
      CODES.PASS_GROUP_EXPAND,
      `그룹 ${groupId}의 클립 ${total}개를 대상으로 확장 선택했습니다.`,
      { groupId },
    ),
  );
  reasons.push(...picked.reasons);

  if (groupState === "전부") {
    reasons.push(
      reason("pass", CODES.PASS_GROUP_ALL, `그룹 ${groupId}이(가) 전부 선택되었습니다.`, {
        groupId,
      }),
    );
  } else if (groupState === "일부") {
    reasons.push(
      reason(
        "warning",
        CODES.WARN_GROUP_PARTIAL,
        `그룹 ${groupId}이(가) 일부만 선택되었습니다 (${selectedCount}/${total}).`,
        { groupId, selected: selectedCount, total },
      ),
    );
  } else {
    reasons.push(
      reason(
        "warning",
        CODES.WARN_GROUP_NONE,
        `그룹 ${groupId}에서 선택된 클립이 없습니다 (0/${total}).`,
        { groupId, selected: 0, total },
      ),
    );
  }

  return {
    nextSelection,
    nextAnchor: firstSelected ? firstSelected.id : null,
    reasons,
    meta: {
      group: { groupId, state: groupState, selected: selectedCount, total },
      lockedExcluded: picked.lockedExcluded,
      lockedIncluded: picked.lockedIncluded,
    },
  };
}

export function applyOperation(state, op, timeline, lockedPolicy) {
  const baseReasons = [];
  if (op === null || typeof op !== "object" || Array.isArray(op) || typeof op.type !== "string") {
    baseReasons.push(
      reason("error", CODES.ERR_OP_FORMAT, "연산은 type 문자열을 가진 객체여야 합니다."),
    );
    return unchanged(state.selection, state.anchor, baseReasons);
  }

  switch (op.type) {
    case "single":
      return applySingle(state, op, timeline, lockedPolicy);
    case "toggle":
      return applyToggle(state, op, timeline, lockedPolicy);
    case "range":
      return applyRange(state, op, timeline, lockedPolicy);
    case "selectAll":
      return applySelectAll(state, op, timeline, lockedPolicy);
    case "clear":
      return applyClear(state);
    case "trackAll":
      return applyTrackAll(state, op, timeline, lockedPolicy);
    case "groupExpand":
      return applyGroupExpand(state, op, timeline, lockedPolicy);
    default:
      baseReasons.push(
        reason("error", CODES.ERR_UNKNOWN_OP, `알 수 없는 연산 종류입니다: ${op.type}`, {
          opType: op.type,
        }),
      );
      return unchanged(state.selection, state.anchor, baseReasons);
  }
}
