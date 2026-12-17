// 판정 사유 코드와 분류 상수 (한국어 사유 코드)
export const SEVERITY = Object.freeze({
  ERROR: 'error',
  WARNING: 'warning',
  PASS: 'pass',
});

export const CODES = Object.freeze({
  IN_OUT_INVERTED: '인아웃_역전',
  FRAME_OUT_OF_RANGE: '프레임_범위_이탈',
  INVALID_FRAME: '프레임_값_오류',
  INVALID_TIMELINE: '타임라인_길이_오류',
  INVALID_CLIP: '클립_구간_오류',
  UNKNOWN_MODE: '모드_오류',
  NO_SELECTED_CLIPS: '선택_클립_없음',
  SELECTED_CLIP_NOT_FOUND: '선택_클립_미존재',
  SELECTION_NO_OVERLAP: '선택_구간_겹침_없음',
  SELECTION_PARTIAL_OVERLAP: '선택_클립_부분_포함',
  SELECTION_CLIP_OUTSIDE: '선택_클립_범위_이탈',
  HANDLE_OUT_OF_BOUNDS: '핸들_경계_초과',
  EMPTY_SEGMENT: '빈_구간',
  SILENCE_ONLY: '무음_구간',
  AUDIO_MISSING: '오디오_누락',
  AUDIO_MISMATCH: '오디오_구간_불일치',
  SUBTITLE_MISSING: '자막_누락',
  SUBTITLE_MISMATCH: '자막_구간_불일치',
  EMPTY_OUTPUT: '출력_길이_없음',
});

export const STATUS_LABELS = Object.freeze({
  error: '오류',
  warning: '경고',
  pass: '통과',
});

export const SEVERITY_LABELS = Object.freeze({
  error: '오류',
  warning: '경고',
  pass: '통과',
});

export function createIssue(code, severity, message, details) {
  const issue = { code, severity, message };
  if (details && typeof details === 'object' && Object.keys(details).length > 0) {
    issue.details = details;
  }
  return issue;
}
