export const REASON = Object.freeze({
  STRUCTURE_CORRUPT: '구조_손상',
  CHECKSUM_MISMATCH: '체크섬_불일치',
  SCHEMA_INCOMPATIBLE: '스키마_비호환',
  MEDIA_MISSING: '미디어_누락',
  OLDER_THAN_MANUAL: '수동저장보다_오래됨',
  REVISION_REGRESSION: '리비전_역행',
  TIME_REGRESSION: '시각_역행',
  DUPLICATE_ID: '중복_ID',
  LATEST_HEALTHY: '최신_정상본',
  FALLBACK_HEALTHY: '차순위_정상본',
  KEEP_RECENT: '최근_N개_유지',
  KEEP_INTERVAL: '시간간격_유지',
  DELETE_INTERVAL: '시간간격_미충족_삭제',
  DELETE_INVALID: '손상본_삭제',
  EMPTY_LIST: '빈_목록',
});

export const STATUS = Object.freeze({
  PASS: '통과',
  WARNING: '경고',
  ERROR: '오류',
});

export const EXCLUSION_CODES = Object.freeze([
  REASON.STRUCTURE_CORRUPT,
  REASON.CHECKSUM_MISMATCH,
  REASON.SCHEMA_INCOMPATIBLE,
  REASON.MEDIA_MISSING,
]);

export const WARNING_CODES = Object.freeze([
  REASON.OLDER_THAN_MANUAL,
  REASON.REVISION_REGRESSION,
  REASON.TIME_REGRESSION,
  REASON.DUPLICATE_ID,
]);

export const DEFAULT_POLICY = Object.freeze({
  keepRecent: 5,
  minIntervalMinutes: 30,
});

export const DEFAULT_SUPPORTED_SCHEMA_VERSIONS = Object.freeze([1, 2]);

export const MESSAGES = Object.freeze({
  [REASON.STRUCTURE_CORRUPT]: '스냅샷 구조가 손상되었습니다.',
  [REASON.CHECKSUM_MISMATCH]: '체크섬이 일치하지 않습니다.',
  [REASON.SCHEMA_INCOMPATIBLE]: '지원하지 않는 스키마 버전입니다.',
  [REASON.MEDIA_MISSING]: '참조 미디어 일부가 누락되었습니다.',
  [REASON.OLDER_THAN_MANUAL]: '마지막 수동 저장보다 오래된 자동저장입니다.',
  [REASON.REVISION_REGRESSION]: '이전 스냅샷보다 프로젝트 리비전이 낮습니다.',
  [REASON.TIME_REGRESSION]: '이전 스냅샷보다 생성 시각이 이전입니다.',
  [REASON.DUPLICATE_ID]: '스냅샷 ID가 중복됩니다.',
  [REASON.LATEST_HEALTHY]: '정상 스냅샷 중 가장 최신입니다.',
  [REASON.FALLBACK_HEALTHY]: '정상 스냅샷 후보입니다.',
  [REASON.KEEP_RECENT]: '보관 정책의 최근 N개 범위에 포함됩니다.',
  [REASON.KEEP_INTERVAL]: '보관 시간 간격을 충족합니다.',
  [REASON.DELETE_INTERVAL]: '보관 시간 간격 내 중복 스냅샷입니다.',
  [REASON.DELETE_INVALID]: '무결성 검사를 통과하지 못한 스냅샷입니다.',
  [REASON.EMPTY_LIST]: '스냅샷 목록이 비어 있어 복구 후보가 없습니다.',
});
