export const REASON_CODES = Object.freeze({
  ERR_INPUT: { level: "error", message: "입력 형식이 올바르지 않습니다." },
  ERR_CLIP_ID_DUPLICATE: { level: "error", message: "클립 ID가 중복되었습니다." },
  ERR_CLIP_INTERVAL: { level: "error", message: "클립 구간이 올바르지 않습니다." },
  ERR_CLIP_QUALITY: { level: "error", message: "클립 품질 점수가 0~1 범위를 벗어났습니다." },
  ERR_CLIP_SHAPE: { level: "error", message: "클립의 태그·인물·장소 형식이 올바르지 않습니다." },
  ERR_TARGET_INVALID: { level: "error", message: "목표 구성이 올바르지 않습니다." },
  ERR_LOCK_INVALID: { level: "error", message: "잠금 구간이 올바르지 않습니다." },
  ERR_LOCK_OVERLAP: { level: "error", message: "잠금 구간끼리 겹칩니다." },
  ERR_NO_CANDIDATES: { level: "error", message: "해당 구간의 후보 클립이 없습니다." },

  LOCK_OVERLAP_BLOCKED: { level: "error", message: "제안 구간이 잠금 구간과 겹쳐 차단되었습니다." },
  LOCK_MOVE_BLOCKED: { level: "error", message: "잠금 구간을 이동하려는 제안이 차단되었습니다." },
  LOCK_DELETE_BLOCKED: { level: "error", message: "잠금 구간을 삭제하려는 제안이 차단되었습니다." },
  LOCK_PRESERVED: { level: "info", message: "잠금 구간이 그대로 보존되었습니다." },
  LOCK_FREE_REGION: { level: "info", message: "잠금 구간 앞뒤 빈 구간을 자동 채움 대상으로 표시했습니다." },
  PROPOSAL_ALLOWED: { level: "info", message: "빈 구간 제안이 허용되었습니다." },

  WARN_DURATION_OVER: { level: "warning", message: "총 길이가 목표 길이를 초과했습니다." },
  WARN_DURATION_UNDER: { level: "warning", message: "총 길이가 목표 길이에 미달했습니다." },
  WARN_LOW_COVERAGE: { level: "warning", message: "요구 태그 커버리지가 낮습니다." },
  WARN_HIGH_DUPLICATION: { level: "warning", message: "장소·인물 중복이 많습니다." },

  LOCK_VIOLATION_MISSING: { level: "error", message: "잠금 클립이 몽타주 안에 없습니다." },
  LOCK_VIOLATION_MOVED: { level: "error", message: "잠금 클립의 위치가 이동되었습니다." },
  LOCK_VIOLATION_OVERLAP: { level: "error", message: "다른 클립이 잠금 구간과 겹칩니다." },

  PASS_RANKING: { level: "info", message: "후보 랭킹을 산출했습니다." },
  PASS_COMPARISON: { level: "info", message: "A/B 비교표를 산출했습니다." },
  PASS_ALL: { level: "info", message: "검사 항목을 모두 통과했습니다." },
});

export function makeFinding(code, detail) {
  const def = REASON_CODES[code];
  if (!def) {
    throw new Error(`Unknown reason code: ${code}`);
  }
  const finding = { level: def.level, code, message: def.message };
  if (detail !== undefined && detail !== null) {
    finding.detail = String(detail);
  }
  return finding;
}
