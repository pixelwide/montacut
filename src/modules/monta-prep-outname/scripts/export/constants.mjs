/**
 * 판정 사유 코드, 정책 기본값, 프리셋 확장자, Windows 예약어 정의.
 * 의존성 없는 순수 데이터 모듈.
 */

export const REASON = Object.freeze({
  DUPLICATE_OUTPUT_PATH: Object.freeze({
    severity: "error",
    label: "중복 출력 경로",
    message: "같은 경로로 중복 출력됩니다.",
  }),
  EXISTING_FILE_OVERWRITE: Object.freeze({
    severity: "error",
    label: "기존 파일 덮어쓰기",
    message: "기존 파일을 덮어씁니다.",
  }),
  EXISTING_FILE_OVERWRITE_ALLOWED: Object.freeze({
    severity: "warning",
    label: "기존 파일 덮어쓰기 허용",
    message: "기존 파일 덮어쓰기가 정책상 허용됩니다.",
  }),
  CASE_INSENSITIVE_COLLISION: Object.freeze({
    severity: "error",
    label: "대소문자 충돌",
    message: "대소문자만 다른 경로와 충돌합니다(macOS/Windows).",
  }),
  UNICODE_NORMALIZATION_COLLISION: Object.freeze({
    severity: "error",
    label: "유니코드 정규화 충돌",
    message: "유니코드 정규화(NFC/NFD)가 같은 경로와 충돌합니다.",
  }),
  FORBIDDEN_CHARACTER: Object.freeze({
    severity: "error",
    label: "금지 문자",
    message: "파일명에 금지 문자가 포함되어 안전한 문자로 대체했습니다.",
  }),
  RESERVED_NAME: Object.freeze({
    severity: "error",
    label: "예약어",
    message: "Windows 예약어(CON, PRN, AUX, NUL, COM1~9, LPT1~9)를 파일명으로 사용할 수 없습니다.",
  }),
  FILENAME_TOO_LONG: Object.freeze({
    severity: "error",
    label: "파일명 길이 초과",
    message: "파일명이 정책의 최대 길이를 초과했습니다.",
  }),
  PATH_TOO_LONG: Object.freeze({
    severity: "error",
    label: "경로 길이 초과",
    message: "전체 경로가 정책의 최대 길이를 초과했습니다.",
  }),
  EXTENSION_PRESET_MISMATCH: Object.freeze({
    severity: "warning",
    label: "확장자-프리셋 불일치",
    message: "확장자가 프리셋의 예상 확장자와 다릅니다.",
  }),
  UNKNOWN_PRESET: Object.freeze({
    severity: "warning",
    label: "알 수 없는 프리셋",
    message: "정책에 정의되지 않은 프리셋입니다.",
  }),
  EMPTY_FILENAME: Object.freeze({
    severity: "error",
    label: "빈 파일명",
    message: "파일명이 비어 있어 작업 ID 기반 대체 이름을 사용했습니다.",
  }),
  TRAILING_DOT_OR_SPACE: Object.freeze({
    severity: "warning",
    label: "끝 점/공백",
    message: "파일명 끝의 점 또는 공백을 제거했습니다.",
  }),
  SUFFIX_APPLIED: Object.freeze({
    severity: "warning",
    label: "접미사 적용",
    message: "충돌을 피하기 위해 결정적 접미사를 적용했습니다.",
  }),
  COLLISION_UNRESOLVED: Object.freeze({
    severity: "error",
    label: "충돌 미해결",
    message: "최대 접미사 시도 횟수를 초과해 고유한 파일명을 찾지 못했습니다.",
  }),
});

export const STATUS_LABEL = Object.freeze({
  pass: "통과",
  warning: "경고",
  error: "오류",
});

export const SEVERITY_LABEL = Object.freeze({
  error: "오류",
  warning: "경고",
});

export const DEFAULT_PRESET_EXTENSIONS = Object.freeze({
  "youtube-1080p": ".mp4",
  "youtube-1440p": ".mp4",
  "youtube-4k": ".mp4",
  "shorts-1080p": ".mp4",
  "prores-422": ".mov",
  "prores-4444": ".mov",
  "webm-1080p": ".webm",
  "audio-wav": ".wav",
  "audio-mp3": ".mp3",
  "gif-preview": ".gif",
});

export const DEFAULT_FORBIDDEN_CHARS = Object.freeze([
  "/",
  "\\",
  ":",
  "*",
  "?",
  '"',
  "<",
  ">",
  "|",
]);

export const DEFAULT_POLICY = Object.freeze({
  allowOverwrite: false,
  caseInsensitive: true,
  unicodeNormalization: "NFC",
  maxFilenameLength: 120,
  maxPathLength: 240,
  forbiddenChars: DEFAULT_FORBIDDEN_CHARS,
  forbiddenCharReplacement: "-",
  collapseReplacementRuns: true,
  trimTrailingDotsAndSpaces: true,
  suffix: Object.freeze({
    strategy: "increment",
    separator: "-",
    start: 2,
    maxAttempts: 1000,
  }),
  presetExtensions: DEFAULT_PRESET_EXTENSIONS,
});

export const RESERVED_NAME_PATTERN = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function createIssue(code, options = {}) {
  const def = REASON[code];
  if (!def) {
    throw new Error(`알 수 없는 사유 코드: ${code}`);
  }
  const { message, ...extra } = options;
  return {
    severity: def.severity,
    code,
    label: def.label,
    message: message ?? def.message,
    ...extra,
  };
}
