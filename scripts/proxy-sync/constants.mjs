/**
 * 판정 상태, 사유 코드, 기본 정책 상수.
 * 모든 사유 코드와 설명은 한국어로 제공한다.
 */

export const STATUS = Object.freeze({
  PASS: '통과',
  WARNING: '경고',
  ERROR: '오류',
});

export const CODES = Object.freeze({
  // 입력 검증
  INPUT_MISSING: '입력_누락',
  REQUIRED_FIELD_MISSING: '필수_필드_누락',
  INPUT_VALUE_INVALID: '입력_값_오류',
  POLICY_VALUE_INVALID: '정책_값_오류',
  CHANNEL_LAYOUT_INVALID: '채널_레이아웃_불일치',
  TIMECODE_FORMAT_INVALID: '타임코드_형식_오류',

  // 길이 차이
  DURATION_OK: '길이_차이_정상',
  DURATION_EXCEEDED: '길이_차이_초과',

  // 프레임레이트
  FRAMERATE_OK: '프레임레이트_일치',
  FRAMERATE_MISMATCH: '프레임레이트_불일치',

  // 샘플레이트 / 샘플 수
  SAMPLERATE_SAME_OK: '샘플레이트_동일',
  SAMPLERATE_CONVERTED_OK: '샘플레이트_변환_정상',
  SAMPLERATE_ROUNDING_ERROR: '샘플레이트_반올림_오차',
  SAMPLE_COUNT_MISMATCH: '샘플_수_불일치',

  // 채널 구성 / 다운믹스
  CHANNEL_OK: '채널_구성_일치',
  CHANNEL_DOWNMIX_OK: '채널_다운믹스_정상',
  CHANNEL_DOWNMIX_MISSING: '채널_다운믹스_누락',
  CHANNEL_MISSING: '채널_누락',
  CHANNEL_ORDER_MISMATCH: '채널_순서_불일치',
  CHANNEL_COUNT_MISMATCH: '채널_수_불일치',

  // 시작 타임코드
  TIMECODE_OK: '타임코드_일치',
  TIMECODE_MISMATCH: '타임코드_불일치',

  // 프레임 경계 정렬
  FRAME_ALIGN_OK: '프레임_경계_정렬',
  FRAME_ALIGN_ERROR: '프레임_경계_비정렬',

  // 무음 패딩
  PADDING_NOT_NEEDED: '패딩_불필요',
  PADDING_NEEDED: '무음_패딩_필요',
});

export const DEFAULT_POLICY = Object.freeze({
  /** 프레임 경계 정렬 및 허용 오프셋(ms) */
  maxOffsetMs: 5,
  /** 원본·프록시 길이 차이 허용치(ms) */
  maxDurationDiffMs: 20,
  /** 샘플레이트 변환 시 허용 샘플 반올림 오차(샘플 수) */
  maxSampleRoundingSamples: 1,
  /** 프레임레이트 비교 허용 오차(fps) */
  frameRateTolerance: 0.001,
  /** 무음 패딩 필요 경고 기준(ms) */
  silencePaddingThresholdMs: 0.5,
});

export const POLICY_KEYS = Object.freeze(Object.keys(DEFAULT_POLICY));

export const REQUIRED_MEDIA_FIELDS = Object.freeze([
  'durationMs',
  'frameRate',
  'audioSampleRate',
  'channelCount',
  'channelLayout',
  'startTimecode',
]);

export const CHECK_KEYS = Object.freeze({
  INPUT: 'input',
  DURATION: 'duration',
  FRAMERATE: 'frameRate',
  SAMPLERATE: 'sampleRate',
  CHANNELS: 'channels',
  TIMECODE: 'timecode',
  FRAME_ALIGN: 'frameAlignment',
  PADDING: 'padding',
});

export const CHECK_NAMES = Object.freeze({
  [CHECK_KEYS.INPUT]: '입력 검증',
  [CHECK_KEYS.DURATION]: '길이 차이',
  [CHECK_KEYS.FRAMERATE]: '프레임레이트',
  [CHECK_KEYS.SAMPLERATE]: '샘플레이트·샘플 수',
  [CHECK_KEYS.CHANNELS]: '채널 구성',
  [CHECK_KEYS.TIMECODE]: '시작 타임코드',
  [CHECK_KEYS.FRAME_ALIGN]: '프레임 경계 정렬',
  [CHECK_KEYS.PADDING]: '무음 패딩',
});
