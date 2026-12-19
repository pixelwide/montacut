export function makeWord(text, startMs, endMs, confidence = 0.9) {
  return { text, startMs, endMs, confidence };
}

export function makeSegment(
  id,
  startMs,
  endMs,
  speakerId,
  text,
  words = [],
) {
  return { id, startMs, endMs, speakerId, text, words };
}

export function baseInput(overrides = {}) {
  return {
    id: 'test-input',
    title: '테스트 입력',
    timeline: { durationMs: 10000, cutBoundariesMs: [] },
    policy: {},
    segments: [
      makeSegment('seg-001', 1000, 3000, 'S1', '안녕하세요.', [
        makeWord('안녕하세요.', 1000, 2900, 0.95),
      ]),
      makeSegment('seg-002', 3200, 6000, 'S2', '반갑습니다.', [
        makeWord('반갑습니다.', 3200, 5900, 0.94),
      ]),
    ],
    ...overrides,
  };
}
