/**
 * 몬타컷 내보내기 호환성 매트릭스와 추정 상수.
 * 모든 값은 순수 메타데이터 기반의 제안용 가정이며, 실제 인코더/플랫폼 정책과
 * 다를 수 있다. README의 가정 절을 함께 본다.
 */

export const CONTAINERS = Object.freeze(['mp4', 'mov', 'webm']);
export const VIDEO_CODECS = Object.freeze(['h264', 'hevc', 'av1', 'prores']);
export const AUDIO_CODECS = Object.freeze(['aac', 'opus', 'pcm']);

/** 'ok' | 'caution'(경고) | 'incompatible'(오류) */
export const CONTAINER_VIDEO_COMPAT = Object.freeze({
  mp4: Object.freeze({
    h264: 'ok',
    hevc: 'ok',
    av1: 'ok',
    prores: 'incompatible',
  }),
  mov: Object.freeze({
    h264: 'ok',
    hevc: 'ok',
    av1: 'ok',
    prores: 'ok',
  }),
  webm: Object.freeze({
    h264: 'incompatible',
    hevc: 'incompatible',
    av1: 'ok',
    prores: 'incompatible',
  }),
});

export const CONTAINER_AUDIO_COMPAT = Object.freeze({
  mp4: Object.freeze({
    aac: 'ok',
    opus: 'caution',
    pcm: 'incompatible',
  }),
  mov: Object.freeze({
    aac: 'ok',
    opus: 'caution',
    pcm: 'ok',
  }),
  webm: Object.freeze({
    aac: 'incompatible',
    opus: 'ok',
    pcm: 'incompatible',
  }),
});

export const PIXEL_FORMATS = Object.freeze([
  'yuv420p',
  'yuv422p',
  'yuv444p',
  'yuv420p10le',
  'yuv422p10le',
  'yuv444p10le',
  'yuva444p10le',
  'nv12',
]);

export const CODEC_PIXEL_FORMATS = Object.freeze({
  h264: Object.freeze(['yuv420p', 'yuv422p', 'yuv444p', 'nv12']),
  hevc: Object.freeze(['yuv420p', 'yuv420p10le', 'yuv422p10le', 'yuv444p10le', 'nv12']),
  av1: Object.freeze(['yuv420p', 'yuv420p10le', 'yuv444p10le']),
  prores: Object.freeze(['yuv422p10le', 'yuv444p10le', 'yuva444p10le']),
});

export const DEFAULT_PIXEL_FORMAT = Object.freeze({
  h264: 'yuv420p',
  hevc: 'yuv420p',
  av1: 'yuv420p',
  prores: 'yuv422p10le',
});

export const COLOR_SPACES = Object.freeze(['bt709', 'bt2020', 'bt601', 'srgb', 'display-p3']);

const COLOR_SPACE_ALIASES = Object.freeze({
  'bt709': 'bt709',
  'bt.709': 'bt709',
  'rec709': 'bt709',
  'rec.709': 'bt709',
  'bt2020': 'bt2020',
  'bt.2020': 'bt2020',
  'rec2020': 'bt2020',
  'rec.2020': 'bt2020',
  'bt601': 'bt601',
  'bt.601': 'bt601',
  'rec601': 'bt601',
  'srgb': 'srgb',
  's-rgb': 'srgb',
  'display-p3': 'display-p3',
  'displayp3': 'display-p3',
  'p3': 'display-p3',
});

/** 색공간 문자열을 정규화한다. 알 수 없으면 null. */
export function normalizeColorSpace(value) {
  if (typeof value !== 'string') return null;
  const key = value.trim().toLowerCase();
  return COLOR_SPACE_ALIASES[key] ?? null;
}

/**
 * 오디오 코덱별로 그대로 인코딩 가능한 샘플레이트.
 * Opus는 내부적으로 48kHz로 동작하므로 48kHz만 무변환으로 본다.
 */
export const AUDIO_SAMPLE_RATES = Object.freeze({
  aac: Object.freeze([8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000]),
  opus: Object.freeze([48000]),
  pcm: Object.freeze([44100, 48000, 88200, 96000, 192000]),
});

export const MAX_AUDIO_CHANNELS = 8;

/** 압축 오디오 기본 비트레이트(kbps). 3채널 이상은 2배로 가정한다. */
export const DEFAULT_AUDIO_BITRATE_KBPS = Object.freeze({
  aac: 128,
  opus: 96,
  pcm: null, // 샘플레이트 × 채널 × 16bit로 계산
});

export const PCM_BIT_DEPTH = 16;

/** 컨테이너 오버헤드 비율(가정). */
export const CONTAINER_OVERHEAD_RATIO = Object.freeze({
  mp4: 0.015,
  mov: 0.01,
  webm: 0.02,
});

/**
 * 코덱별 상대 인코딩 시간 계수(가정).
 * 1920x1080@30 1초를 CPU 단일 스레드로 인코딩할 때 걸리는 초의 범위로 해석한다.
 * 하드웨어 가속·2패스·필터 비용은 제외한다.
 */
export const CODEC_TIME_FACTORS = Object.freeze({
  h264: Object.freeze({ low: 0.5, high: 1.0 }),
  hevc: Object.freeze({ low: 1.0, high: 2.0 }),
  av1: Object.freeze({ low: 2.0, high: 4.5 }),
  prores: Object.freeze({ low: 0.25, high: 0.6 }),
});

export const REFERENCE_WORKLOAD = Object.freeze({
  width: 1920,
  height: 1080,
  fps: 30,
});

export const TIME_ASSUMPTIONS = Object.freeze([
  '인코딩 시간은 1920x1080@30을 기준 작업량 1.0으로 두고, 출력 픽셀 수 × fps에 비례한다고 가정한다.',
  '코덱별 상대 계수(h264 0.5~1.0, hevc 1.0~2.0, av1 2.0~4.5, prores 0.25~0.6)는 경험적 제안값이다.',
  '단일 CPU 인코딩, 하드웨어 가속 없음, 2패스·필터·톤매핑 비용 제외를 가정한다.',
]);

export const SIZE_ASSUMPTIONS = Object.freeze([
  '예상 용량 = (비디오 kbps + 오디오 kbps) × 1000 / 8 × 길이(초) × (1 + 컨테이너 오버헤드 비율).',
  '컨테이너 오버헤드 비율은 mp4 1.5%, mov 1.0%, webm 2.0%로 가정한다.',
  '플랫폼 용량 비교는 정책의 용량 여유율(sizeHeadroomRatio)을 더한 보수적 용량으로 수행한다.',
  'PCM 오디오 비트레이트는 샘플레이트 × 채널 × 16bit로 계산한다.',
]);

export const GLOBAL_ASSUMPTIONS = Object.freeze([
  ...SIZE_ASSUMPTIONS,
  ...TIME_ASSUMPTIONS,
  '실제 미디어 파일을 읽지 않고 합성 메타데이터만으로 판정한다.',
  '모든 판정은 제안이며 최종 인코더·플랫폼 검수 후 반영한다.',
]);
