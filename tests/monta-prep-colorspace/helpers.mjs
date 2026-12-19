import { analyzeClip, normalizeProject } from '../../src/modules/monta-prep-colorspace/scripts/color/index.mjs';

export function makeProject(overrides = {}) {
  const base = {
    name: '테스트 프로젝트',
    workingColorspace: 'bt709',
    export: {
      colorspace: 'bt709',
      range: 'limited',
      bitDepth: 8,
      dithering: 'none',
    },
    tonemapping: 'none',
    logConversion: 'none',
  };
  const { export: exportOverrides = {}, ...rest } = overrides;
  return normalizeProject({
    ...base,
    ...rest,
    export: {
      ...base.export,
      ...exportOverrides,
    },
  });
}

export function makeClip(overrides = {}) {
  return {
    id: 'clip-test-01',
    colorspace: 'bt709',
    transfer: 'gamma',
    range: 'limited',
    bitDepth: 8,
    hdrMetadata: false,
    ...overrides,
  };
}

export function checkClip(clipOverrides = {}, projectOverrides = {}) {
  const project = makeProject(projectOverrides);
  return analyzeClip(makeClip(clipOverrides), project, 0);
}

export function codesOf(result) {
  return result.reasons.map((reason) => reason.code);
}
