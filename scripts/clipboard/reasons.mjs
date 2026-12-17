// 판정 사유 코드와 한국어 기본 메시지 정의.
// 모든 모듈은 이 파일의 코드/문구를 공유한다.

export const REASONS = {
  PASS: { level: 'pass', ko: '붙여넣기 연산이 정상 적용되었습니다.' },

  // 입력 구조/참조 오류
  INVALID_TIMELINE: { level: 'error', ko: '타임라인 구조가 유효하지 않습니다.' },
  INVALID_TRACK: { level: 'error', ko: '트랙 구조가 유효하지 않습니다.' },
  DUPLICATE_TRACK_ID: { level: 'error', ko: '트랙 ID가 중복되었습니다.' },
  INVALID_CLIP: { level: 'error', ko: '클립 구조가 유효하지 않습니다.' },
  DUPLICATE_CLIP_ID: { level: 'error', ko: '클립 ID가 중복되었습니다.' },
  UNKNOWN_TRACK_REF: { level: 'error', ko: '존재하지 않는 트랙을 참조합니다.' },
  INVALID_CLIP_NUMBER: { level: 'error', ko: '클립의 프레임 값이 정수가 아닙니다.' },
  INVALID_CLIP_RANGE: {
    level: 'error',
    ko: '클립 종료 프레임이 시작 프레임보다 크지 않습니다.',
  },
  NEGATIVE_FRAME: { level: 'error', ko: '프레임 값이 음수입니다.' },
  SOURCE_RANGE_INVERTED: {
    level: 'error',
    ko: '소스 구간이 역전되었습니다(sourceIn >= sourceOut).',
  },

  // 클립보드/요청 오류
  EMPTY_CLIPBOARD: { level: 'error', ko: '클립보드 페이로드가 비어 있습니다.' },
  INVALID_CLIPBOARD: { level: 'error', ko: '클립보드 구조가 유효하지 않습니다.' },
  CLIPBOARD_EXPIRED: { level: 'error', ko: '클립보드가 만료되었습니다.' },
  INVALID_REQUEST: { level: 'error', ko: '붙여넣기 요청이 유효하지 않습니다.' },
  INVALID_ID_RULE: { level: 'error', ko: '새 ID 생성 규칙이 유효하지 않습니다.' },

  // 붙여넣기 연산 오류
  ID_COLLISION: {
    level: 'error',
    ko: '새 클립 ID가 기존 클립 또는 다른 새 클립과 충돌합니다.',
  },
  TRACK_SHIFT_OUT_OF_RANGE: {
    level: 'error',
    ko: '트랙 오프셋 적용 결과가 트랙 범위를 벗어납니다.',
  },
  LOCKED_TRACK_INTRUSION: { level: 'error', ko: '잠긴 트랙을 침범합니다.' },
  LOCKED_CLIP_INTRUSION: { level: 'error', ko: '잠긴 클립을 변경합니다.' },
  OVERLAP_CONFLICT: { level: 'error', ko: '같은 트랙에서 클립이 겹칩니다.' },
  RIPPLE_CROSSING_CLIP: {
    level: 'error',
    ko: '삽입 지점을 가로지르는 클립이 있어 리플 삽입할 수 없습니다.',
  },
  RIPPLE_SHIFT_MISMATCH: {
    level: 'error',
    ko: '리플 삽입 시 뒤 클립 이동량이 일관되지 않습니다.',
  },
  GROUP_OFFSET_BROKEN: {
    level: 'error',
    ko: '붙여넣은 그룹 클립의 상대 오프셋이 보존되지 않았습니다.',
  },
  GROUP_RELATION_BROKEN: {
    level: 'error',
    ko: '기존 그룹 관계가 깨졌습니다.',
  },

  // 경고
  CLIP_SPLIT: { level: 'warning', ko: '덮어쓰기로 기존 클립이 분할되었습니다.' },
  GROUP_MERGED: {
    level: 'warning',
    ko: '붙여넣은 그룹이 기존 그룹과 합쳐졌습니다.',
  },
};

export function reasonMessage(code) {
  return REASONS[code]?.ko ?? code;
}

/**
 * 사유 객체 생성. detail 로 구체적 설명을, extra 로 부가 정보를 덧붙인다.
 * @param {string} code
 * @param {string} [detail]
 * @param {object} [extra]
 */
export function makeIssue(code, detail, extra = {}) {
  const base = reasonMessage(code);
  const message = detail ? `${base} (${detail})` : base;
  return {
    code,
    message,
    ...(detail ? { detail } : {}),
    ...extra,
  };
}
