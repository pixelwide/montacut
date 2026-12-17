// 판정 사유 코드(한국어)와 보조 생성기.
// 모든 판정은 { severity, code, message, ...detail } 형태의 reason 객체로 남긴다.

export const CODES = {
  // 통과
  PASS_SINGLE: "통과_단일선택",
  PASS_TOGGLE_ADD: "통과_토글선택_추가",
  PASS_TOGGLE_REMOVE: "통과_토글선택_해제",
  PASS_RANGE: "통과_범위선택",
  PASS_RANGE_CROSS_TRACK: "통과_트랙경계범위",
  PASS_SELECT_ALL: "통과_전체선택",
  PASS_CLEAR: "통과_선택해제",
  PASS_TRACK_ALL: "통과_트랙전체선택",
  PASS_GROUP_EXPAND: "통과_그룹확장선택",
  PASS_GROUP_ALL: "통과_그룹전체선택",

  // 경고
  WARN_LOCKED_EXCLUDED: "경고_잠긴클립제외",
  WARN_LOCKED_INCLUDED: "경고_잠긴클립포함",
  WARN_GROUP_PARTIAL: "경고_그룹일부선택",
  WARN_GROUP_NONE: "경고_그룹선택없음",

  // 오류
  ERR_UNKNOWN_CLIP: "오류_존재하지않는클립",
  ERR_UNKNOWN_TRACK: "오류_존재하지않는트랙",
  ERR_UNKNOWN_GROUP: "오류_존재하지않는그룹",
  ERR_ANCHOR_MISSING: "오류_앵커없음",
  ERR_UNKNOWN_OP: "오류_알수없는연산",
  ERR_OP_FORMAT: "오류_연산형식",
  ERR_INPUT_FORMAT: "오류_입력형식",
  ERR_DUPLICATE_ID: "오류_중복클립ID",
  ERR_CLIP_FIELD: "오류_클립필드",
  ERR_LOCKED_POLICY: "오류_잠금정책",
};

export const SEVERITIES = ["pass", "warning", "error"];

export function reason(severity, code, message, detail = {}) {
  return { severity, code, message, ...detail };
}

export function statusFromReasons(reasons) {
  if (reasons.some((r) => r.severity === "error")) return "error";
  if (reasons.some((r) => r.severity === "warning")) return "warning";
  return "pass";
}

export function statusLabel(status) {
  if (status === "pass") return "통과";
  if (status === "warning") return "경고";
  if (status === "error") return "오류";
  return status;
}
