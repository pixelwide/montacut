export function makeClip(overrides = {}) {
  return {
    id: "clip-1",
    track: "effect",
    start: 0,
    duration: 1,
    gainDb: 0,
    fadeIn: 0,
    fadeOut: 0,
    peakDbfs: -12,
    rmsDbfs: -18,
    ...overrides,
  };
}

export function makeInput(overrides = {}) {
  return {
    project: { id: "test-project", name: "테스트 프로젝트" },
    targetLufs: -16,
    truePeakCeilingDb: -1,
    sampleRate: 48000,
    channels: 2,
    rules: { lufsToleranceLu: 100 },
    clips: [],
    ducking: [],
    ...overrides,
  };
}

export function codesOf(result) {
  return result.findings.map((finding) => finding.code);
}
