/**
 * 사유 코드 및 한국어 메시지 정의.
 * severity: 'pass' | 'warning' | 'error'
 */

export const REASON_CODES = Object.freeze({
  OK_SYNC: { severity: 'pass', message: '비디오와 오디오가 동기 정합입니다.' },
  OK_J_CUT: { severity: 'pass', message: '오디오가 선행하는 정상 J컷입니다.' },
  OK_L_CUT: { severity: 'pass', message: '오디오가 후행하는 정상 L컷입니다.' },
  OK_J_L_CUT: { severity: 'pass', message: '오디오가 선행·후행하는 정상 복합 컷입니다.' },

  ERR_INVALID_CLIP: { severity: 'error', message: '클립 입력값이 올바르지 않습니다.' },
  ERR_NEGATIVE_VIDEO_LENGTH: { severity: 'error', message: '비디오 구간 길이가 음수입니다.' },
  ERR_NEGATIVE_AUDIO_LENGTH: { severity: 'error', message: '오디오 구간 길이가 음수입니다.' },

  WARN_OFFSET_EXCEEDED: { severity: 'warning', message: '오프셋이 최대 허용치를 초과했습니다.' },
  WARN_RANGE_MISMATCH: { severity: 'warning', message: '비디오 구간과 오디오 구간이 일치하지 않습니다.' },
  WARN_CLIP_TOO_SHORT: { severity: 'warning', message: '클립 길이가 최소 길이보다 짧습니다.' },
  WARN_AUDIO_OVERLAP: { severity: 'warning', message: '인접 클립의 오디오가 겹칩니다.' },
  WARN_AUDIO_GAP: { severity: 'warning', message: '인접 클립의 오디오에 빈틈이 있습니다.' },
  WARN_LOCKED_ALIGNMENT_BLOCKED: {
    severity: 'warning',
    message: '잠금 클립은 이동할 수 없어 정렬 제안이 차단되었습니다.',
  },
  WARN_SUGGESTION_MIN_LENGTH_VIOLATION: {
    severity: 'warning',
    message: '정렬 제안 적용 시 최소 클립 길이를 위반합니다.',
  },

  SUGGEST_NONE: { severity: 'pass', message: '정렬 제안이 필요하지 않습니다.' },
  SUGGEST_ALIGN_AUDIO: { severity: 'pass', message: '오디오 구간을 정책 한도에 맞게 정렬할 것을 제안합니다.' },

  INFO_EMPTY_TIMELINE: { severity: 'pass', message: '타임라인에 클립이 없습니다.' },
});

export const CLASSIFICATION_LABELS = Object.freeze({
  sync: '동기',
  j_cut: 'J컷(오디오 선행)',
  l_cut: 'L컷(오디오 후행)',
  j_l_cut: '복합 컷(오디오 선행+후행)',
  mismatch: '구간 불일치',
  invalid: '입력 오류',
});

export const OK_CODE_BY_CLASSIFICATION = Object.freeze({
  sync: 'OK_SYNC',
  j_cut: 'OK_J_CUT',
  l_cut: 'OK_L_CUT',
  j_l_cut: 'OK_J_L_CUT',
});

export const STATUS_LABELS = Object.freeze({
  pass: '통과',
  warning: '경고',
  error: '오류',
});

/**
 * 코드에 해당하는 한국어 기본 메시지를 반환한다.
 * @param {string} code
 * @returns {string}
 */
export function messageForCode(code) {
  return REASON_CODES[code]?.message ?? '알 수 없는 사유입니다.';
}

/**
 * 코드에 해당하는 severity를 반환한다.
 * @param {string} code
 * @returns {'pass'|'warning'|'error'}
 */
export function severityForCode(code) {
  return REASON_CODES[code]?.severity ?? 'error';
}
