import assert from 'node:assert/strict';

export function baseClips() {
  return [
    { id: 'c1', trackId: 'v1', startMs: 0, durationMs: 1000, locked: false },
    { id: 'c2', trackId: 'v1', startMs: 1000, durationMs: 1000, locked: false },
  ];
}

export function baseInput(overrides = {}) {
  return {
    tracks: [
      { id: 'v1', kind: 'video' },
      { id: 'a1', kind: 'audio' },
    ],
    clips: baseClips(),
    request: {
      clipId: 'c1',
      proposedStartMs: 0,
      snapThresholdMs: 0,
      playheadMs: null,
      markers: [],
    },
    ...overrides,
  };
}

export function expectValidationError(fn, code, pattern) {
  assert.throws(fn, (error) => {
    assert.equal(error.name, 'ValidationError');
    assert.equal(error.code, code);
    assert.match(error.message, pattern);
    return true;
  });
}
