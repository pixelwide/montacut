// 판정 사유 코드 정의: [심각도, 한국어 기본 메시지]
export const CODES = {
  // 타임라인 / 클립
  TIMELINE_MISSING: ["error", "타임라인 정보가 없습니다."],
  TIMELINE_TOTAL_INVALID: ["error", "총 길이 프레임은 1 이상의 정수여야 합니다."],
  TIMELINE_FPS_INVALID: ["error", "fps는 0보다 큰 유한수여야 합니다."],
  TIMELINE_OK: ["pass", "타임라인 길이와 fps가 유효합니다."],
  CLIP_RANGE_INVALID: ["error", "클립 구간이 유효하지 않습니다. 프레임은 정수이고 시작이 종료보다 작아야 하며 타임라인 범위 안이어야 합니다."],
  CLIP_OVERLAP: ["warning", "클립 구간이 서로 겹칩니다."],
  CLIP_BOUNDARIES_CHECKED: ["pass", "구간 내 클립 경계 통과 이벤트를 확인했습니다."],

  // 인/아웃 구간
  RANGE_MISSING: ["error", "인/아웃 구간이 없습니다."],
  RANGE_INVALID_NUMBER: ["error", "인/아웃 값은 유한한 수여야 합니다."],
  RANGE_IN_NEGATIVE: ["error", "인 포인트가 0보다 작습니다."],
  RANGE_OUT_NEGATIVE: ["error", "아웃 포인트가 0보다 작습니다."],
  RANGE_OUT_EXCEEDS_TOTAL: ["error", "아웃 포인트가 타임라인 총 길이를 초과합니다."],
  RANGE_IN_GE_OUT: ["error", "인 포인트가 아웃 포인트보다 크거나 같습니다."],
  RANGE_NON_INTEGER: ["warning", "인/아웃 포인트가 정수 프레임이 아닙니다."],
  RANGE_OK: ["pass", "인/아웃 구간이 유효합니다."],

  // 루프 구간
  LOOP_DISABLED: ["pass", "루프가 꺼져 있어 루프 구간 검사를 건너뜁니다."],
  LOOP_RANGE_MISSING: ["error", "루프가 켜져 있지만 루프 구간이 없습니다."],
  LOOP_RANGE_INVALID_NUMBER: ["error", "루프 구간 값은 유한한 수여야 합니다."],
  LOOP_IN_NEGATIVE: ["error", "루프 인 포인트가 0보다 작습니다."],
  LOOP_OUT_NEGATIVE: ["error", "루프 아웃 포인트가 0보다 작습니다."],
  LOOP_OUT_EXCEEDS_TOTAL: ["error", "루프 아웃 포인트가 타임라인 총 길이를 초과합니다."],
  LOOP_LENGTH_ZERO: ["error", "루프 구간 길이가 0 이하입니다."],
  LOOP_OUTSIDE_INOUT: ["error", "루프 구간이 인/아웃 구간 밖에 있습니다."],
  LOOP_NON_INTEGER: ["warning", "루프 구간이 정수 프레임이 아닙니다."],
  LOOP_OK: ["pass", "루프 구간이 유효합니다."],

  // 플레이헤드
  PLAYHEAD_MISSING: ["error", "플레이헤드 위치가 없습니다."],
  PLAYHEAD_INVALID: ["error", "플레이헤드 위치는 유한한 수여야 합니다."],
  PLAYHEAD_OUT_OF_TOTAL: ["error", "플레이헤드 위치가 타임라인 범위를 벗어났습니다."],
  PLAYHEAD_NOT_INTEGER: ["warning", "플레이헤드 위치가 정수 프레임이 아닙니다."],
  PLAYHEAD_OUTSIDE_RANGE: ["warning", "플레이헤드 위치가 인/아웃 구간 밖에 있습니다."],
  PLAYHEAD_OUTSIDE_LOOP: ["warning", "플레이헤드 위치가 루프 구간 밖에 있습니다."],
  PLAYHEAD_OK: ["pass", "플레이헤드 위치가 유효합니다."],

  // 재생 속도
  SPEED_MISSING: ["error", "재생 속도가 없습니다."],
  SPEED_INVALID: ["error", "재생 속도는 유한한 수여야 합니다."],
  SPEED_ZERO: ["error", "재생 속도가 0입니다."],
  SPEED_OUT_OF_RANGE: ["error", "재생 속도는 절댓값 0.25~4배 범위여야 합니다."],
  SPEED_OK: ["pass", "재생 속도가 유효합니다."],

  // 상태 / 전이
  STATE_INVALID: ["error", "현재 상태가 stopped, playing, shuttle 중 하나가 아닙니다."],
  STATE_OK: ["pass", "현재 상태가 유효합니다."],
  SHUTTLE_DIRECTION_INVALID: ["error", "셔틀 상태에는 방향(1 또는 -1)이 필요합니다."],
  SHUTTLE_DIRECTION_CONFLICT: ["error", "셔틀 방향이 재생 속도의 부호와 일치하지 않습니다."],
  TRANSITION_TARGET_INVALID: ["error", "전이 대상 상태가 stopped, playing, shuttle 중 하나가 아닙니다."],
  TRANSITION_NOOP: ["warning", "이미 같은 상태로의 전이 요청입니다."],
  TRANSITION_SPEED_REQUIRED: ["error", "재생 상태로 전이하려면 0이 아닌 유효한 속도가 필요합니다."],
  TRANSITION_SHUTTLE_DIRECTION_REQUIRED: ["error", "셔틀 상태로 전이하려면 방향(1 또는 -1)이 필요합니다."],
  TRANSITION_OK: ["pass", "상태 전이가 유효합니다."],

  // 다음 프레임 / 랩어라운드 / 스냅
  NEXT_FRAME_SKIPPED: ["warning", "입력 오류로 다음 프레임을 계산하지 못했습니다."],
  NEXT_FRAME_OK: ["pass", "다음 프레임 계산이 완료되었습니다."],
  LOOP_WRAP_FORWARD: ["pass", "정방향 루프 랩어라운드가 적용되었습니다."],
  LOOP_WRAP_REVERSE: ["pass", "역방향 루프 랩어라운드가 적용되었습니다."],
  RANGE_BOUNDARY_CLAMPED: ["warning", "루프가 꺼져 있어 재생 위치가 인/아웃 경계로 고정되었습니다."],
  FRAME_SNAP_DRIFT: ["warning", "프레임 스냅 오차가 허용치를 초과했습니다."],
  FRAME_SNAP_OK: ["pass", "프레임 스냅 오차가 허용치 이내입니다."],

  // 프레임 스텝
  STEP_INVALID: ["error", "프레임 스텝 요청은 정수여야 합니다."],
  STEP_SKIPPED: ["warning", "입력 오류로 프레임 스텝을 계산하지 못했습니다."],
  STEP_WHILE_PLAYING: ["warning", "재생 중 프레임 스텝 요청이 들어와 정지 상태로 전환합니다."],
  STEP_CLAMPED: ["warning", "프레임 스텝이 인/아웃 경계로 고정되었습니다."],
  STEP_WRAP_FORWARD: ["pass", "프레임 스텝이 루프 구간을 정방향으로 감쌌습니다."],
  STEP_WRAP_REVERSE: ["pass", "프레임 스텝이 루프 구간을 역방향으로 감쌌습니다."],
  STEP_SNAP_DRIFT: ["warning", "프레임 스텝의 스냅 오차가 허용치를 초과했습니다."],
  STEP_OK: ["pass", "프레임 스텝 계산이 완료되었습니다."]
};

export const SEVERITIES = ["error", "warning", "pass"];

export function makeFinding(code, detail) {
  const entry = CODES[code];
  if (!entry) {
    throw new Error(`알 수 없는 사유 코드: ${code}`);
  }
  const [severity, message] = entry;
  const finding = { severity, code, message };
  if (detail !== undefined) {
    finding.detail = detail;
  }
  return finding;
}

export function statusOf(findings) {
  if (findings.some((f) => f.severity === "error")) return "error";
  if (findings.some((f) => f.severity === "warning")) return "warning";
  return "pass";
}

export function summarize(findings) {
  const summary = { error: 0, warning: 0, pass: 0, total: findings.length };
  for (const f of findings) {
    if (f.severity in summary) summary[f.severity] += 1;
  }
  return summary;
}
