export function makeMedia(overrides = {}) {
  return {
    durationMs: 10000,
    frameRate: 30,
    audioSampleRate: 48000,
    channelCount: 2,
    channelLayout: ['L', 'R'],
    startTimecode: '00:00:00:00',
    ...overrides,
  };
}

export function makeCase({ original = {}, proxy = {}, policy = {}, id = 'test-case', label = '테스트' } = {}) {
  return {
    id,
    label,
    original: makeMedia(original),
    proxy: makeMedia(proxy),
    policy,
  };
}

export function codesOf(result) {
  return result.items.map((item) => item.code);
}

export function itemOf(result, check) {
  return result.items.find((item) => item.check === check);
}
