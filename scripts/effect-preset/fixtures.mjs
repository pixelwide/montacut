// 테스트용 합성 입력 생성 헬퍼 (프로덕션 모듈 아님)

export function makePreset(overrides = {}) {
  const preset = {
    id: "preset-blur-pro",
    version: "2.0.0",
    effect: "blur",
    compatibleClips: ["video", "image"],
    migrations: [
      {
        fromVersion: "1.0.0",
        toVersion: "2.0.0",
        renames: { blurRadius: "radius", strength: "intensity" }
      }
    ],
    parameters: [
      { name: "radius", type: "number", min: 0, max: 100, default: 10, unit: "px" },
      { name: "intensity", type: "number", min: 0, max: 1, default: 0.5 },
      { name: "quality", type: "enum", values: ["low", "medium", "high"], default: "medium" },
      { name: "enabled", type: "boolean", default: true },
      { name: "label", type: "string", minLength: 0, maxLength: 24, default: "" }
    ]
  };
  return { ...preset, ...structuredClone(overrides) };
}

export function makeClip(overrides = {}) {
  const clip = {
    id: "clip-video-1",
    kind: "video",
    durationMs: 10000,
    effects: []
  };
  return { ...clip, ...structuredClone(overrides) };
}

export function makeInput(overrides = {}) {
  const input = {
    id: "test-case",
    title: "테스트 케이스",
    preset: makePreset(),
    clip: makeClip(),
    mode: "append",
    overrides: {},
    policy: {}
  };
  const result = { ...input, ...overrides };
  if (overrides.preset) result.preset = overrides.preset;
  if (overrides.clip) result.clip = overrides.clip;
  return result;
}

export function codes(result) {
  return result.findings.map((f) => f.code);
}

export function findingsByCode(result, code) {
  return result.findings.filter((f) => f.code === code);
}
