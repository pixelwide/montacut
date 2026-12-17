/**
 * 합성 키프레임 샘플 케이스.
 * 실제 프로젝트 데이터가 아닌 손으로 만든 값만 사용한다.
 */

export const syntheticCases = [
  {
    id: 'linear-opacity',
    title: '선형 보간 (투명도)',
    property: 'opacity',
    range: { min: 0, max: 1 },
    keyframes: [
      { time: 0, value: 0.2, easing: 'linear' },
      { time: 2, value: 0.8, easing: 'linear' },
    ],
    sampleTimes: [0, 0.5, 1, 1.5, 2],
  },
  {
    id: 'hold-opacity',
    title: 'Hold 보간 (투명도)',
    property: 'opacity',
    range: { min: 0, max: 1 },
    keyframes: [
      { time: 0, value: 0.1, easing: 'hold' },
      { time: 1.5, value: 1, easing: 'hold' },
      { time: 3, value: 0.4, easing: 'linear' },
    ],
    sampleTimes: [0, 0.75, 1.5, 2.2, 3],
  },
  {
    id: 'ease-in-out-scale',
    title: 'Ease-in-out 보간 (크기)',
    property: 'scale',
    range: { min: 0.5, max: 3 },
    keyframes: [
      { time: 0, value: 0.5, easing: 'ease-in-out' },
      { time: 2, value: 2.5, easing: 'ease-in-out' },
    ],
    sampleTimes: [0, 0.5, 1, 1.5, 2],
  },
  {
    id: 'cubic-bezier-position',
    title: 'Cubic-bezier 보간 (위치 X)',
    property: 'positionX',
    range: { min: -100, max: 200 },
    keyframes: [
      {
        time: 0,
        value: -100,
        easing: { type: 'cubic-bezier', points: [0.25, 0.1, 0.25, 1] },
      },
      { time: 1.2, value: 200, easing: 'linear' },
    ],
    sampleTimes: [0, 0.3, 0.6, 0.9, 1.2],
  },
  {
    id: 'duplicate-key-later-wins',
    title: '중복 시각 키 (뒤 키 우선)',
    property: 'volume',
    range: { min: 0, max: 1 },
    keyframes: [
      { time: 0, value: 0.2, easing: 'linear' },
      { time: 1, value: 0.3, easing: 'linear' },
      { time: 1, value: 0.9, easing: 'linear' },
      { time: 2, value: 0.5, easing: 'linear' },
    ],
    sampleTimes: [0, 0.5, 1, 1.5, 2],
  },
  {
    id: 'extrapolation-hold',
    title: '구간 밖 외삽 (앞/뒤 고정)',
    property: 'opacity',
    range: { min: 0, max: 1 },
    keyframes: [
      { time: 1, value: 0.25, easing: 'ease-out' },
      { time: 2, value: 0.75, easing: 'ease-in' },
    ],
    sampleTimes: [0, 0.5, 1, 1.5, 2, 2.5, 3],
  },
  {
    id: 'bezier-fallback-and-clamp',
    title: '잘못된 베지어 제어점 대체와 범위 클램프',
    property: 'opacity',
    range: { min: 0, max: 1 },
    keyframes: [
      {
        time: 0,
        value: 0.1,
        easing: { type: 'cubic-bezier', points: [1.4, 0, 0.2, 1] },
      },
      { time: 1, value: 0.9, easing: 'linear' },
    ],
    sampleTimes: [0, 0.5, 1],
  },
  {
    id: 'bezier-overshoot-clamp',
    title: '베지어 오버슈트와 범위 클램프',
    property: 'positionY',
    range: { min: -50, max: 50 },
    keyframes: [
      {
        time: 0,
        value: 0,
        easing: { type: 'cubic-bezier', points: [0.34, 1.56, 0.64, 1] },
      },
      { time: 1, value: 50, easing: 'ease-in-out' },
      { time: 2, value: 0, easing: 'ease-in-out' },
    ],
    sampleTimes: [0, 0.4, 0.7, 1, 1.5, 2],
  },
];
