// export-snapshot-edit-lock/constants.mjs
// 내보내기 스냅샷 고정·렌더 중 편집 안내·취소 폐기·완료 차이 요약 상태 모델 상수.
// 모든 공개 이름은 EXPORT_SNAPSHOT_ 접두사로 형제 모듈과의 export 충돌을 피한다.

export const EXPORT_SNAPSHOT_MODULE_ID = 'export-snapshot-edit-lock';

// 스냅샷 레코드 스키마 버전(스냅샷 자체 버전).
export const EXPORT_SNAPSHOT_VERSION = 1;

// 상태 직렬화 스키마 버전(저장/복원 포맷 버전).
export const EXPORT_SNAPSHOT_STATE_VERSION = 1;

export const EXPORT_SNAPSHOT_STATUS = Object.freeze({
  IDLE: 'idle',
  RENDERING: 'rendering',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
});

export const EXPORT_SNAPSHOT_STATUSES = Object.freeze([
  EXPORT_SNAPSHOT_STATUS.IDLE,
  EXPORT_SNAPSHOT_STATUS.RENDERING,
  EXPORT_SNAPSHOT_STATUS.COMPLETED,
  EXPORT_SNAPSHOT_STATUS.CANCELLED,
]);

export const EXPORT_SNAPSHOT_FORMATS = Object.freeze(['mp4', 'mov', 'gif']);

export const EXPORT_SNAPSHOT_NOTICE_CODES = Object.freeze({
  IDLE: 'EXPORT_SNAPSHOT_IDLE',
  LOCKED: 'EXPORT_SNAPSHOT_LOCKED',
  BASELINE: 'EXPORT_SNAPSHOT_BASELINE_NOTICE',
  COMPLETED: 'EXPORT_SNAPSHOT_COMPLETED',
  DIFF_SUMMARY: 'EXPORT_SNAPSHOT_DIFF_SUMMARY',
  CANCELLED: 'EXPORT_SNAPSHOT_CANCELLED',
});

export const EXPORT_SNAPSHOT_BASELINE_TITLE = '출력은 시작 시점 기준';

export const EXPORT_SNAPSHOT_TEXT = Object.freeze({
  idleTitle: '내보내기 대기',
  idleMessage: '진행 중인 내보내기 스냅샷이 없습니다.',
  lockedTitle: '내보내기 스냅샷 고정됨',
  lockedMessage: '시작 시점의 프로젝트 스냅샷으로 렌더 중입니다. 타임라인 편집은 계속할 수 있습니다.',
  baselineTitle: EXPORT_SNAPSHOT_BASELINE_TITLE,
  baselineMessage:
    '내보내기 시작 시점의 프로젝트 스냅샷으로 렌더 중입니다. 렌더 중 편집한 내용은 이번 출력에 반영되지 않습니다.',
  completedTitle: '출력 완료',
  completedMessage: '출력 시점과 현재 프로젝트가 같습니다.',
  diffTitle: '완료 후 프로젝트 차이',
  cancelledTitle: '내보내기 취소',
  cancelledMessage: '내보내기를 취소하고 시작 시점 스냅샷을 폐기했습니다.',
  noChanges: '변경 없음',
});

export const EXPORT_SNAPSHOT_DIFF_CATEGORIES = Object.freeze([
  'clips',
  'tracks',
  'subtitles',
  'assets',
  'locks',
  'sequence',
  'markers',
  'other',
]);

export const EXPORT_SNAPSHOT_DIFF_CATEGORY_LABELS = Object.freeze({
  clips: '클립',
  tracks: '트랙',
  subtitles: '자막',
  assets: '미디어',
  locks: '잠금',
  sequence: '시퀀스 설정',
  markers: '마커/비트',
  other: '기타 설정',
});

// 내용 비교에서 제외하는 휘발성 프로젝트 메타 키(개정 번호·저장 시각 등).
// 개정 번호 변화만으로는 "편집 발생"으로 보지 않고 revision delta로만 기록한다.
export const EXPORT_SNAPSHOT_VOLATILE_KEYS = Object.freeze([
  'current_rev',
  'audit_seq',
  'updated_at',
  'saved_at',
  'last_saved_at',
  'last_opened_at',
  'dirty',
]);

export const EXPORT_SNAPSHOT_ERROR_CODES = Object.freeze({
  INVALID_STATE: 'INVALID_STATE',
  INVALID_VERSION: 'INVALID_VERSION',
  INVALID_PROJECT: 'INVALID_PROJECT',
  INVALID_SNAPSHOT: 'INVALID_SNAPSHOT',
  INVALID_EXPORT_ID: 'INVALID_EXPORT_ID',
  INVALID_TIME: 'INVALID_TIME',
  INVALID_FORMAT: 'INVALID_FORMAT',
  INVALID_OUTPUT_PATH: 'INVALID_OUTPUT_PATH',
  INVALID_DESCRIPTION: 'INVALID_DESCRIPTION',
  INVALID_COMMAND: 'INVALID_COMMAND',
  INVALID_RECIPE: 'INVALID_RECIPE',
  INVALID_SERIALIZED: 'INVALID_SERIALIZED',
  INVALID_DIFF_INPUT: 'INVALID_DIFF_INPUT',
  UNKNOWN_OP: 'UNKNOWN_OP',
  UNKNOWN_RECIPE_ACTION: 'UNKNOWN_RECIPE_ACTION',
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  UNSUPPORTED_PATH_STYLE: 'UNSUPPORTED_PATH_STYLE',
  UNSUPPORTED_ENCODER_PROFILE: 'UNSUPPORTED_ENCODER_PROFILE',
  UNSUPPORTED_SHORTCUT_PROFILE: 'UNSUPPORTED_SHORTCUT_PROFILE',
});
