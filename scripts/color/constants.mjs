export const KNOWN_COLORSPACES = Object.freeze(['bt709', 'bt2020', 'srgb', 'log']);
export const KNOWN_TRANSFERS = Object.freeze(['gamma', 'srgb', 'pq', 'hlg', 'log']);
export const KNOWN_RANGES = Object.freeze(['full', 'limited']);
export const VALID_BIT_DEPTHS = Object.freeze([8, 10, 12, 16]);

export const COLORSPACE_ALIASES = Object.freeze({
  'bt.709': 'bt709',
  rec709: 'bt709',
  'rec.709': 'bt709',
  'bt.2020': 'bt2020',
  rec2020: 'bt2020',
  'rec.2020': 'bt2020',
});

export const TRANSFER_ALIASES = Object.freeze({
  sdr: 'gamma',
  bt709: 'gamma',
  'bt.709': 'gamma',
  rec709: 'gamma',
});

export const SEVERITY = Object.freeze({
  ERROR: 'error',
  WARNING: 'warning',
  PASS: 'pass',
});

export const STATUS_LABELS = Object.freeze({
  error: '오류',
  warning: '경고',
  pass: '통과',
});

export const REASON_CODES = Object.freeze({
  UNKNOWN_COLORSPACE: 'UNKNOWN_COLORSPACE',
  UNKNOWN_TRANSFER: 'UNKNOWN_TRANSFER',
  UNKNOWN_RANGE: 'UNKNOWN_RANGE',
  INVALID_BIT_DEPTH: 'INVALID_BIT_DEPTH',
  INVALID_CLIP: 'INVALID_CLIP',
  MISSING_LOG_CONVERSION: 'MISSING_LOG_CONVERSION',
  RANGE_DOUBLE_CONVERSION: 'RANGE_DOUBLE_CONVERSION',
  MISSING_TONEMAPPING_BT2020_TO_BT709: 'MISSING_TONEMAPPING_BT2020_TO_BT709',
  MISSING_TONEMAPPING_HDR_TO_SDR: 'MISSING_TONEMAPPING_HDR_TO_SDR',
  DITHERING_MISSING: 'DITHERING_MISSING',
});

export const REASON_MESSAGES = Object.freeze({
  UNKNOWN_COLORSPACE: '알 수 없는 색공간 값입니다',
  UNKNOWN_TRANSFER: '알 수 없는 전송함수 값입니다',
  UNKNOWN_RANGE: '알 수 없는 범위 값입니다',
  INVALID_BIT_DEPTH: '지원하지 않는 비트심도입니다',
  INVALID_CLIP: '클립 ID가 없거나 클립 항목이 올바르지 않습니다',
  MISSING_LOG_CONVERSION: '로그 클립에 변환 경로가 없습니다',
  RANGE_DOUBLE_CONVERSION: '범위 불일치로 이중 변환 위험이 있습니다',
  MISSING_TONEMAPPING_BT2020_TO_BT709: 'bt2020에서 bt709로 축소하는데 톤매핑 정책이 없습니다',
  MISSING_TONEMAPPING_HDR_TO_SDR: 'HDR 메타데이터가 있는데 SDR 내보내기에 톤매핑 정책이 없습니다',
  DITHERING_MISSING: '10비트 이상 소스를 8비트로 내보내는데 디더링 정책이 없습니다',
});
