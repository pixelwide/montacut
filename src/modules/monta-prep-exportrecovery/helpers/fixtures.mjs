/**
 * 테스트용 합성 입력 생성 도우미.
 */

export function makeChunk(overrides = {}) {
  return {
    chunkId: 'c1',
    startFrame: 0,
    endFrame: 50,
    status: 'completed',
    checksum: 'sha256:c1',
    attempts: 1,
    failureCode: null,
    timelineHash: 'tl-1',
    presetHash: 'ps-1',
    ...overrides,
  };
}

export function makeJob(overrides = {}) {
  return {
    jobId: 'job-test',
    timelineHash: 'tl-1',
    presetHash: 'ps-1',
    totalFrames: 100,
    elapsedMs: 1000,
    failureCode: null,
    checksumManifest: {
      c1: 'sha256:c1',
      c2: 'sha256:c2',
    },
    chunks: [
      makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50, checksum: 'sha256:c1' }),
      makeChunk({ chunkId: 'c2', startFrame: 50, endFrame: 100, checksum: 'sha256:c2' }),
    ],
    ...overrides,
  };
}

export function makePolicy(overrides = {}) {
  return {
    maxRetries: 2,
    reuse: {
      requireTimelineHashMatch: true,
      requirePresetHashMatch: true,
      requireChecksum: true,
    },
    lowCompletionThreshold: 0.5,
    backoffBaseSeconds: 15,
    backoffMaxSeconds: 300,
    repeatFailureThreshold: 2,
    ...overrides,
  };
}

export function makeInput(jobOverrides = {}, policyOverrides = {}) {
  return {
    job: makeJob(jobOverrides),
    policy: makePolicy(policyOverrides),
  };
}
