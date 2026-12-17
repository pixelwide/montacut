// 판정 사유 코드와 한국어 기본 메시지 정의.
// 모든 모듈은 이 파일의 코드/문구를 공유한다.

export const REASONS = {
  PASS: { level: 'pass', ko: '연산이 정상 적용되었습니다.' },

  // 구조/참조 오류
  INVALID_TIMELINE: { level: 'error', ko: '타임라인 구조가 유효하지 않습니다.' },
  INVALID_CLIP: { level: 'error', ko: '클립 구조가 유효하지 않습니다.' },
  DUPLICATE_TRACK_ID: { level: 'error', ko: '트랙 ID가 중복되었습니다.' },
  DUPLICATE_CLIP_ID: { level: 'error', ko: '클립 ID가 중복되었습니다.' },
  DUPLICATE_GROUP_ID: { level: 'error', ko: '그룹 ID가 중복되었습니다.' },
  EMPTY_GROUP: { level: 'error', ko: '빈 그룹입니다.' },
  DUPLICATE_MEMBERSHIP: { level: 'error', ko: '클립이 그룹에 중복 소속되어 있습니다.' },
  UNKNOWN_CLIP_REF: { level: 'error', ko: '존재하지 않는 클립을 참조합니다.' },
  UNKNOWN_GROUP_REF: { level: 'error', ko: '존재하지 않는 그룹을 참조합니다.' },
  UNKNOWN_GROUP: { level: 'error', ko: '존재하지 않는 그룹입니다.' },
  UNKNOWN_TRACK_REF: { level: 'error', ko: '존재하지 않는 트랙을 참조합니다.' },
  UNKNOWN_LINKED_AUDIO: { level: 'error', ko: '링크 오디오 클립이 존재하지 않습니다.' },
  SELF_LINKED_AUDIO: { level: 'error', ko: '클립이 자기 자신을 링크 오디오로 참조합니다.' },
  GROUP_MEMBERSHIP_MISMATCH: {
    level: 'error',
    ko: '클립의 그룹 ID와 그룹 구성원 목록이 일치하지 않습니다.',
  },

  // 잠금/연산 오류
  LOCKED_CLIP_BLOCKS_GROUP: {
    level: 'error',
    ko: '잠긴 클립이 포함되어 그룹 연산이 차단되었습니다.',
  },
  LOCKED_CLIP: { level: 'error', ko: '잠긴 클립에는 연산할 수 없습니다.' },
  LOCKED_LINKED_AUDIO: {
    level: 'error',
    ko: '잠긴 링크 오디오 때문에 이동할 수 없습니다.',
  },
  CLIP_IN_GROUP: {
    level: 'error',
    ko: '그룹에 소속된 클립은 개별 이동할 수 없습니다. 먼저 그룹을 해제하세요.',
  },
  INVALID_OPERATION: { level: 'error', ko: '알 수 없거나 잘못된 연산입니다.' },
  INVALID_DELTA: { level: 'error', ko: '이동량 또는 트림량이 유효하지 않습니다.' },

  // 불변식 위반 오류
  OVERLAP_CONFLICT: { level: 'error', ko: '같은 트랙에서 클립이 겹칩니다.' },
  NEGATIVE_START: { level: 'error', ko: '클립 시작 시간이 음수가 됩니다.' },
  TRACK_BOUNDARY_EXCEEDED: { level: 'error', ko: '클립이 트랙 경계를 벗어납니다.' },
  TRACK_SHIFT_OUT_OF_RANGE: {
    level: 'error',
    ko: '트랙 이동이 트랙 목록 범위를 벗어납니다.',
  },
  TRIM_INVALID_DURATION: {
    level: 'error',
    ko: '트림 결과 클립 길이가 0 이하가 됩니다.',
  },
  INVALID_DURATION: { level: 'error', ko: '클립 길이가 유효하지 않습니다.' },

  // 경고
  LINKED_AUDIO_MOVED: { level: 'warning', ko: '링크 오디오가 함께 이동했습니다.' },
  LINKED_AUDIO_DETACHED: { level: 'warning', ko: '링크 오디오 연결이 해제되었습니다.' },
  GROUP_DISSOLVED: { level: 'warning', ko: '그룹이 해제되었습니다.' },
  GROUP_REMOVED_EMPTY: {
    level: 'warning',
    ko: '구성원이 사라져 빈 그룹이 제거되었습니다.',
  },
  CLIP_DELETED: { level: 'warning', ko: '클립이 삭제되었습니다.' },
  GROUP_LOCK_IMPACT: {
    level: 'warning',
    ko: '그룹 내 클립이 잠겨 이후 그룹 연산이 차단됩니다.',
  },
  NO_CHANGE: { level: 'warning', ko: '변경 사항이 없습니다.' },
};

export function reasonMessage(code) {
  return REASONS[code]?.ko ?? code;
}

/**
 * 사유 객체 생성. detail/extra 로 구체적 설명과 부가 정보를 덧붙인다.
 * @param {string} code
 * @param {string} [detail]
 * @param {Record<string, unknown>} [extra]
 */
export function issue(code, detail, extra = {}) {
  const base = reasonMessage(code);
  const message = detail ? `${base} ${detail}` : base;
  return { code, message, ...extra };
}
