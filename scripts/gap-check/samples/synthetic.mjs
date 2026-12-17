/**
 * 합성 샘플 모음 (실제 미디어 파일 없음)
 *
 * 각 샘플은 { name, title, input } 형태이며 input은 analyzeTimeline에 그대로 전달할 수 있다.
 */

const BASE_POLICY = Object.freeze({
  allowedGap: 1,
  blackBrightness: 0.1,
  freezeDiff: 0.05,
  minDuration: 2,
});

function brightSamples(times) {
  return times.map((time) => ({ time, brightness: 0.6, diff: 0.3 }));
}

function range(start, end, step = 1) {
  const out = [];
  for (let t = start; t <= end + 1e-9; t += step) {
    out.push(Math.round(t * 1000) / 1000);
  }
  return out;
}

const samples = [
  {
    name: 'normal',
    title: '정상 타임라인',
    input: {
      policy: { ...BASE_POLICY },
      clips: [
        { id: 'a', track: 'main', start: 0, duration: 5 },
        { id: 'b', track: 'main', start: 5, duration: 5 },
      ],
      samples: brightSamples(range(0, 10)),
    },
  },
  {
    name: 'gap',
    title: '허용 갭 초과',
    input: {
      policy: { ...BASE_POLICY },
      clips: [
        { id: 'a', track: 'main', start: 0, duration: 4 },
        { id: 'b', track: 'main', start: 6, duration: 4 },
      ],
      samples: brightSamples(range(0, 10)),
    },
  },
  {
    name: 'black',
    title: '블랙 프레임 지속',
    input: {
      policy: { ...BASE_POLICY },
      clips: [{ id: 'a', track: 'main', start: 0, duration: 10 }],
      samples: range(0, 10).map((time) => ({
        time,
        brightness: time >= 2 && time <= 6 ? 0.05 : 0.8,
        diff: 0.4,
      })),
    },
  },
  {
    name: 'freeze',
    title: '프리즈 프레임 지속',
    input: {
      policy: { ...BASE_POLICY },
      clips: [{ id: 'a', track: 'main', start: 0, duration: 10 }],
      samples: range(0, 10).map((time) => ({
        time,
        brightness: 0.7,
        diff: time >= 3 && time <= 7 ? 0.01 : 0.4,
      })),
    },
  },
  {
    name: 'short-ignored',
    title: '최소 지속 시간보다 짧아 무시되는 구간',
    input: {
      policy: { ...BASE_POLICY },
      clips: [
        { id: 'a', track: 'main', start: 0, duration: 5 },
        { id: 'b', track: 'main', start: 5, duration: 5 },
      ],
      samples: [0, 1, 2, 3, 4, 5, 5.5, 6, 7, 8, 9, 10].map((time) => ({
        time,
        brightness: time === 2 || time === 3 ? 0.05 : 0.7,
        diff: time === 5 || time === 5.5 ? 0.01 : 0.4,
      })),
    },
  },
  {
    name: 'input-error',
    title: '입력 오류(중복 ID·겹침·길이 0)',
    input: {
      policy: { ...BASE_POLICY },
      clips: [
        { id: 'a', track: 'main', start: 0, duration: 4 },
        { id: 'b', track: 'main', start: 3, duration: 2 },
        { id: 'a', track: 'sub', start: 0, duration: 2 },
        { id: 'c', track: 'sub', start: 5, duration: 0 },
      ],
      samples: brightSamples(range(0, 6)),
    },
  },
  {
    name: 'mixed',
    title: '갭·블랙·프리즈 혼합(정렬 확인)',
    input: {
      policy: { ...BASE_POLICY },
      clips: [
        { id: 'a', track: 'main', start: 0, duration: 4 },
        { id: 'b', track: 'main', start: 6, duration: 4 },
      ],
      samples: range(0, 10).map((time) => ({
        time,
        brightness: time >= 1 && time <= 3 ? 0.05 : 0.7,
        diff: time >= 5 && time <= 8 ? 0.01 : 0.4,
      })),
    },
  },
];

export const SAMPLE_NAMES = Object.freeze(samples.map((sample) => sample.name));

export function listSamples() {
  return samples.map((sample) => ({ name: sample.name, title: sample.title }));
}

export function getSample(name) {
  const found = samples.find((sample) => sample.name === name);
  if (!found) {
    throw new Error(
      `알 수 없는 샘플: ${name} (사용 가능: ${SAMPLE_NAMES.join(', ')})`,
    );
  }
  return found;
}

export default samples;
