/**
 * 합성 샘플 메타 쌍 모음.
 * expected는 테스트 검증용 기대값이며 분석기 입력에서는 무시된다.
 */

const stereo = ['L', 'R'];
const surround51 = ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'];

function media(overrides = {}) {
  return {
    durationMs: 10000,
    frameRate: 30,
    audioSampleRate: 48000,
    channelCount: 2,
    channelLayout: stereo,
    startTimecode: '00:00:00:00',
    ...overrides,
  };
}

export const SAMPLES = [
  {
    id: 'case-01-normal',
    label: '정상(모든 항목 일치)',
    original: media(),
    proxy: media(),
    policy: {},
    expected: {
      status: '통과',
      mustInclude: [
        '길이_차이_정상',
        '프레임레이트_일치',
        '샘플레이트_동일',
        '채널_구성_일치',
        '타임코드_일치',
        '프레임_경계_정렬',
        '패딩_불필요',
      ],
      mustNotInclude: [],
    },
  },
  {
    id: 'case-02-duration-exceeded',
    label: '길이 차이 초과',
    original: media({ durationMs: 10000 }),
    proxy: media({ durationMs: 10100 }),
    policy: { maxDurationDiffMs: 20, maxOffsetMs: 5 },
    expected: {
      status: '오류',
      mustInclude: ['길이_차이_초과'],
      mustNotInclude: ['길이_차이_정상'],
    },
  },
  {
    id: 'case-03-samplerate-convert',
    label: '샘플레이트 변환(반올림 허용)',
    original: media({ durationMs: 1000.5, audioSampleRate: 48000 }),
    proxy: media({ durationMs: 1000.5, audioSampleRate: 44100 }),
    policy: { maxOffsetMs: 5, maxSampleRoundingSamples: 1 },
    expected: {
      status: '통과',
      mustInclude: ['샘플레이트_변환_정상'],
      mustNotInclude: ['샘플레이트_반올림_오차'],
    },
  },
  {
    id: 'case-04-samplerate-rounding-error',
    label: '샘플레이트 변환 반올림 오차 초과',
    original: media({ durationMs: 1000.5, audioSampleRate: 48000 }),
    proxy: media({ durationMs: 1000.5, audioSampleRate: 44100, sampleCount: 44130 }),
    policy: { maxOffsetMs: 5, maxSampleRoundingSamples: 1 },
    expected: {
      status: '오류',
      mustInclude: ['샘플레이트_반올림_오차'],
      mustNotInclude: ['샘플레이트_변환_정상'],
    },
  },
  {
    id: 'case-05-channel-downmix-missing',
    label: '채널 다운믹스 누락',
    original: media({ channelCount: 6, channelLayout: surround51 }),
    proxy: media({ channelCount: 2, channelLayout: ['L', 'C'] }),
    policy: {},
    expected: {
      status: '오류',
      mustInclude: ['채널_다운믹스_누락'],
      mustNotInclude: ['채널_다운믹스_정상'],
    },
  },
  {
    id: 'case-06-channel-order',
    label: '채널 순서 오류',
    original: media({ channelCount: 2, channelLayout: ['L', 'R'] }),
    proxy: media({ channelCount: 2, channelLayout: ['R', 'L'] }),
    policy: {},
    expected: {
      status: '오류',
      mustInclude: ['채널_순서_불일치'],
      mustNotInclude: ['채널_구성_일치'],
    },
  },
  {
    id: 'case-07-channel-downmix-ok',
    label: '채널 다운믹스 정상(5.1→스테레오)',
    original: media({ channelCount: 6, channelLayout: surround51 }),
    proxy: media({ channelCount: 2, channelLayout: ['L', 'R'] }),
    policy: {},
    expected: {
      status: '통과',
      mustInclude: ['채널_다운믹스_정상'],
      mustNotInclude: ['채널_다운믹스_누락'],
    },
  },
  {
    id: 'case-08-timecode-mismatch',
    label: '시작 타임코드 불일치',
    original: media({ startTimecode: '00:00:00:00' }),
    proxy: media({ startTimecode: '00:00:01:00' }),
    policy: {},
    expected: {
      status: '오류',
      mustInclude: ['타임코드_불일치'],
      mustNotInclude: ['타임코드_일치'],
    },
  },
  {
    id: 'case-09-frame-misalignment',
    label: '프레임 경계 비정렬',
    original: media({ durationMs: 10000, frameRate: 30 }),
    proxy: media({ durationMs: 10010, frameRate: 30 }),
    policy: { maxDurationDiffMs: 20, maxOffsetMs: 5 },
    expected: {
      status: '오류',
      mustInclude: ['프레임_경계_비정렬'],
      mustNotInclude: ['프레임_경계_정렬'],
    },
  },
  {
    id: 'case-10-padding-needed',
    label: '무음 패딩 필요',
    original: media({ durationMs: 10000, frameRate: 25 }),
    proxy: media({ durationMs: 9960, frameRate: 25 }),
    policy: { maxDurationDiffMs: 50, maxOffsetMs: 5, silencePaddingThresholdMs: 0.5 },
    expected: {
      status: '경고',
      mustInclude: ['무음_패딩_필요', '길이_차이_정상', '프레임_경계_정렬'],
      mustNotInclude: ['무음_패딩_불필요'],
    },
  },
  {
    id: 'case-11-empty-input',
    label: '빈 입력(원본·프록시 없음)',
    original: null,
    proxy: null,
    expected: {
      status: '오류',
      mustInclude: ['입력_누락'],
      mustNotInclude: [],
    },
  },
  {
    id: 'case-12-empty-object',
    label: '빈 객체 입력',
    expected: {
      status: '오류',
      mustInclude: ['입력_누락'],
      mustNotInclude: [],
    },
  },
];

export default SAMPLES;
