import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FREEZE_HOLD_VERSION,
  DEFAULT_FREEZE_HOLD_FPS,
  MIN_FREEZE_HOLD_FRAMES,
  MAX_FREEZE_HOLD_FRAMES,
  FREEZE_HOLD_MODES,
  FREEZE_HOLD_AUDIO_POLICIES,
  FREEZE_HOLD_POSITIONS,
  FREEZE_HOLD_BLOCK_REASONS,
  createFreezeHoldState,
  normalizeFreezeHoldState,
  getFreezeHoldTrack,
  getFreezeHoldClip,
  getFreezeHoldTimelineDuration,
  computeFreezeHoldSegments,
  getFreezeHoldBadge,
  validateFreezeHoldInsert,
  planFreezeHoldInsert,
  canInsertFreezeHold,
  insertFreezeHold,
  planFreezeHoldDurationChange,
  setFreezeHoldDuration,
  planFreezeHoldRelease,
  releaseFreezeHold,
  setFreezeHoldMode,
  executeFreezeHoldCommand,
  runFreezeHoldRecipe,
  serializeFreezeHoldState,
  deserializeFreezeHoldState,
} from '../src/modules/clip-freeze-frame-hold.mjs';

function makeState(extra = {}) {
  return createFreezeHoldState({
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'a', start: 0, duration: 60, sourceIn: 100, hasAudio: true },
          { id: 'b', start: 90, duration: 30, sourceIn: 0, hasAudio: false },
          { id: 'c', start: 130, duration: 20, hasAudio: true },
        ],
      },
      {
        id: 'v2',
        clips: [{ id: 'm1', start: 0, duration: 200, hasAudio: true }],
      },
    ],
    ...extra,
  });
}

function clipsOf(state, trackId = 'v1') {
  return getFreezeHoldTrack(state, trackId).clips;
}

function startsOf(state, trackId = 'v1') {
  return clipsOf(state, trackId).map((clip) => [clip.id, clip.start]);
}

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

test('createFreezeHoldState: defaults, normalization, sorting, derived sourceFrame', () => {
  const state = createFreezeHoldState({
    tracks: [
      {
        id: 'v1',
        clips: [
          {
            id: 'b',
            start: 90,
            duration: 30,
            holds: [{ id: 'h2', at: 30, durationFrames: 10 }],
          },
          {
            id: 'a',
            start: 0,
            duration: 60,
            sourceIn: 100,
            hasAudio: true,
            holds: [
              { id: 'h1b', at: 30, durationFrames: 7 },
              { id: 'h1a', at: 5, durationFrames: 3 },
            ],
          },
        ],
      },
    ],
  });
  assert.equal(state.version, FREEZE_HOLD_VERSION);
  assert.equal(state.fps, DEFAULT_FREEZE_HOLD_FPS);
  assert.equal(state.mode, FREEZE_HOLD_MODES.RIPPLE);
  assert.deepEqual(state.tracks[0].clips.map((clip) => clip.id), ['a', 'b']);
  const a = getFreezeHoldClip(state, 'a').clip;
  assert.equal(a.start, 0);
  assert.equal(a.duration, 60);
  assert.equal(a.sourceIn, 100);
  assert.equal(a.hasAudio, true);
  assert.equal(a.locked, false);
  // holds sorted by at; sourceFrame derived from sourceIn + min(at, duration-1)
  assert.deepEqual(a.holds, [
    { id: 'h1a', at: 5, durationFrames: 3, sourceFrame: 105 },
    { id: 'h1b', at: 30, durationFrames: 7, sourceFrame: 130 },
  ]);
  const b = getFreezeHoldClip(state, 'b').clip;
  assert.equal(b.sourceIn, 0);
  assert.equal(b.hasAudio, false);
  // boundary end holds the last frame
  assert.equal(b.holds[0].sourceFrame, 29);
  assert.equal(normalizeFreezeHoldState(state).tracks.length, 1);
  assert.equal(getFreezeHoldTrack(state, 'v1').id, 'v1');
  assert.equal(getFreezeHoldTrack(state, 'nope'), null);
  assert.equal(getFreezeHoldClip(state, 'nope'), null);
});

test('createFreezeHoldState: rejects malformed input', () => {
  assert.throws(() => createFreezeHoldState(null), TypeError);
  assert.throws(() => createFreezeHoldState({ fps: 0 }), RangeError);
  assert.throws(() => createFreezeHoldState({ mode: 'zip' }), RangeError);
  assert.throws(() => createFreezeHoldState({ tracks: 'x' }), TypeError);
  assert.throws(() => createFreezeHoldState({ tracks: [{}] }), TypeError);
  assert.throws(
    () => createFreezeHoldState({ tracks: [{ id: 'v1', clips: [{ id: 'a', start: -1, duration: 5 }] }] }),
    RangeError,
  );
  assert.throws(
    () => createFreezeHoldState({ tracks: [{ id: 'v1', clips: [{ id: 'a', start: 0, duration: 0 }] }] }),
    RangeError,
  );
  assert.throws(
    () => createFreezeHoldState({ tracks: [{ id: 'v1', clips: [{ id: 'a', start: 0, duration: 5.5 }] }] }),
    RangeError,
  );
  assert.throws(
    () =>
      createFreezeHoldState({
        tracks: [
          { id: 'v1', clips: [] },
          { id: 'v1', clips: [] },
        ],
      }),
    RangeError,
  );
  assert.throws(
    () =>
      createFreezeHoldState({
        tracks: [
          { id: 'v1', clips: [{ id: 'a', start: 0, duration: 10 }] },
          { id: 'v2', clips: [{ id: 'a', start: 0, duration: 10 }] },
        ],
      }),
    RangeError,
  );
  assert.throws(
    () =>
      createFreezeHoldState({
        tracks: [
          {
            id: 'v1',
            clips: [
              {
                id: 'a',
                start: 0,
                duration: 10,
                holds: [{ id: 'h', at: 11, durationFrames: 5 }],
              },
            ],
          },
        ],
      }),
    RangeError,
  );
  assert.throws(
    () =>
      createFreezeHoldState({
        tracks: [
          {
            id: 'v1',
            clips: [
              {
                id: 'a',
                start: 0,
                duration: 10,
                holds: [
                  { id: 'h1', at: 5, durationFrames: 5 },
                  { id: 'h2', at: 5, durationFrames: 5 },
                ],
              },
            ],
          },
        ],
      }),
    RangeError,
  );
  assert.throws(
    () =>
      createFreezeHoldState({
        tracks: [
          {
            id: 'v1',
            clips: [
              {
                id: 'a',
                start: 0,
                duration: 10,
                holds: [{ id: 'h1', at: 5, durationFrames: MAX_FREEZE_HOLD_FRAMES + 1 }],
              },
            ],
          },
        ],
      }),
    RangeError,
  );
});

test('validateFreezeHoldInsert: inside clip position, audio and limits', () => {
  const state = makeState();
  const result = validateFreezeHoldInsert(state, {
    clipId: 'a',
    at: 30,
    durationFrames: 20,
  });
  assert.equal(result.ok, true);
  assert.equal(result.blocked, null);
  assert.equal(result.clipId, 'a');
  assert.equal(result.trackId, 'v1');
  assert.equal(result.position, FREEZE_HOLD_POSITIONS.INSIDE);
  assert.equal(result.isBoundary, false);
  assert.equal(result.sourceFrame, 130);
  assert.equal(result.mode, FREEZE_HOLD_MODES.RIPPLE);
  assert.equal(result.holdId, 'a:hold:1');
  assert.deepEqual(result.limits, {
    min: MIN_FREEZE_HOLD_FRAMES,
    max: MAX_FREEZE_HOLD_FRAMES,
  });
  assert.deepEqual(result.audio, { present: true, policy: 'mute', action: 'mute' });
});

test('validateFreezeHoldInsert: boundary frames start/end hold the correct source frame', () => {
  const state = makeState();
  const start = validateFreezeHoldInsert(state, {
    clipId: 'a',
    at: 0,
    durationFrames: 5,
  });
  assert.equal(start.ok, true);
  assert.equal(start.position, FREEZE_HOLD_POSITIONS.START);
  assert.equal(start.isBoundary, true);
  assert.equal(start.sourceFrame, 100);

  const end = validateFreezeHoldInsert(state, {
    clipId: 'a',
    at: 60,
    durationFrames: 5,
  });
  assert.equal(end.ok, true);
  assert.equal(end.position, FREEZE_HOLD_POSITIONS.END);
  assert.equal(end.isBoundary, true);
  assert.equal(end.sourceFrame, 159);

  const bEnd = validateFreezeHoldInsert(state, {
    clipId: 'b',
    at: 30,
    durationFrames: 5,
  });
  assert.equal(bEnd.position, FREEZE_HOLD_POSITIONS.END);
  assert.equal(bEnd.sourceFrame, 29);
});

test('validateFreezeHoldInsert: range and malformed input defense', () => {
  const state = makeState();
  const code = (command, expected) => {
    const result = validateFreezeHoldInsert(state, command);
    assert.equal(result.ok, false);
    assert.equal(result.blocked.code, expected);
  };
  code({ clipId: 'a', at: 61, durationFrames: 10 }, FREEZE_HOLD_BLOCK_REASONS.OUT_OF_RANGE);
  const outOfRange = validateFreezeHoldInsert(state, {
    clipId: 'a',
    at: 61,
    durationFrames: 10,
  });
  assert.equal(outOfRange.blocked.at, 61);
  assert.equal(outOfRange.blocked.clipDuration, 60);
  code({ clipId: 'a', at: -1, durationFrames: 10 }, FREEZE_HOLD_BLOCK_REASONS.INVALID_AT);
  code({ clipId: 'a', at: 1.5, durationFrames: 10 }, FREEZE_HOLD_BLOCK_REASONS.INVALID_AT);
  code({ clipId: 'a', at: '10', durationFrames: 10 }, FREEZE_HOLD_BLOCK_REASONS.INVALID_AT);
  code({ clipId: 'missing', at: 0, durationFrames: 10 }, FREEZE_HOLD_BLOCK_REASONS.CLIP_NOT_FOUND);
  code({ clipId: '', at: 0, durationFrames: 10 }, FREEZE_HOLD_BLOCK_REASONS.INVALID_CLIP_ID);
  code({ clipId: null, at: 0, durationFrames: 10 }, FREEZE_HOLD_BLOCK_REASONS.INVALID_CLIP_ID);
  assert.equal(
    validateFreezeHoldInsert(null, { clipId: 'a', at: 0, durationFrames: 1 }).blocked.code,
    FREEZE_HOLD_BLOCK_REASONS.INVALID_STATE,
  );
  assert.equal(
    validateFreezeHoldInsert(state, null).blocked.code,
    FREEZE_HOLD_BLOCK_REASONS.INVALID_COMMAND,
  );
});

test('validateFreezeHoldInsert: min/max hold length limits', () => {
  const state = makeState();
  for (const bad of [0, -5, 2.5, MAX_FREEZE_HOLD_FRAMES + 1, '20']) {
    const result = validateFreezeHoldInsert(state, {
      clipId: 'a',
      at: 10,
      durationFrames: bad,
    });
    assert.equal(result.ok, false);
    assert.equal(result.blocked.code, FREEZE_HOLD_BLOCK_REASONS.INVALID_HOLD_DURATION);
    assert.equal(result.blocked.min, MIN_FREEZE_HOLD_FRAMES);
    assert.equal(result.blocked.max, MAX_FREEZE_HOLD_FRAMES);
  }
  assert.equal(
    validateFreezeHoldInsert(state, {
      clipId: 'a',
      at: 10,
      durationFrames: MIN_FREEZE_HOLD_FRAMES,
    }).ok,
    true,
  );
  assert.equal(
    validateFreezeHoldInsert(state, {
      clipId: 'a',
      at: 10,
      durationFrames: MAX_FREEZE_HOLD_FRAMES,
    }).ok,
    true,
  );
});

test('validateFreezeHoldInsert: audio accompaniment judgment', () => {
  const state = makeState();
  const audioOf = (clipId, audioPolicy) => {
    const result = validateFreezeHoldInsert(state, {
      clipId,
      at: 10,
      durationFrames: 10,
      ...(audioPolicy === undefined ? {} : { audioPolicy }),
    });
    assert.equal(result.ok, true);
    return result.audio;
  };
  assert.deepEqual(audioOf('a', 'mute'), { present: true, policy: 'mute', action: 'mute' });
  assert.deepEqual(audioOf('a', 'keep'), { present: true, policy: 'keep', action: 'keep' });
  assert.deepEqual(audioOf('a'), { present: true, policy: 'mute', action: 'mute' });
  assert.deepEqual(audioOf('b', 'keep'), { present: false, policy: 'keep', action: 'none' });
  assert.deepEqual(audioOf('b', 'mute'), { present: false, policy: 'mute', action: 'none' });
  const bad = validateFreezeHoldInsert(state, {
    clipId: 'a',
    at: 10,
    durationFrames: 10,
    audioPolicy: 'boost',
  });
  assert.equal(bad.blocked.code, FREEZE_HOLD_BLOCK_REASONS.INVALID_AUDIO_POLICY);
});

test('validateFreezeHoldInsert: mode, lock and hold conflicts', () => {
  const state = createFreezeHoldState({
    tracks: [
      {
        id: 'v1',
        clips: [
          {
            id: 'a',
            start: 0,
            duration: 60,
            holds: [{ id: 'existing', at: 10, durationFrames: 5 }],
          },
          { id: 'lockedClip', start: 100, duration: 20, locked: true },
        ],
      },
      {
        id: 'v2',
        locked: true,
        clips: [{ id: 'inLockedTrack', start: 0, duration: 20 }],
      },
    ],
  });
  assert.equal(
    validateFreezeHoldInsert(state, {
      clipId: 'a',
      at: 20,
      durationFrames: 5,
      mode: 'warp',
    }).blocked.code,
    FREEZE_HOLD_BLOCK_REASONS.INVALID_MODE,
  );
  assert.equal(
    validateFreezeHoldInsert(state, {
      clipId: 'lockedClip',
      at: 0,
      durationFrames: 5,
    }).blocked.code,
    FREEZE_HOLD_BLOCK_REASONS.LOCKED_CLIP,
  );
  assert.equal(
    validateFreezeHoldInsert(state, {
      clipId: 'inLockedTrack',
      at: 0,
      durationFrames: 5,
    }).blocked.code,
    FREEZE_HOLD_BLOCK_REASONS.LOCKED_TRACK,
  );
  const atConflict = validateFreezeHoldInsert(state, {
    clipId: 'a',
    at: 10,
    durationFrames: 5,
  });
  assert.equal(atConflict.blocked.code, FREEZE_HOLD_BLOCK_REASONS.HOLD_AT_CONFLICT);
  assert.equal(atConflict.blocked.holdId, 'existing');
  assert.equal(
    validateFreezeHoldInsert(state, {
      clipId: 'a',
      at: 20,
      durationFrames: 5,
      holdId: 'existing',
    }).blocked.code,
    FREEZE_HOLD_BLOCK_REASONS.HOLD_ID_CONFLICT,
  );
  assert.equal(
    validateFreezeHoldInsert(state, {
      clipId: 'a',
      at: 20,
      durationFrames: 5,
      holdId: '',
    }).blocked.code,
    FREEZE_HOLD_BLOCK_REASONS.INVALID_HOLD_ID,
  );
  const custom = validateFreezeHoldInsert(state, {
    clipId: 'a',
    at: 20,
    durationFrames: 5,
    holdId: 'my-hold',
  });
  assert.equal(custom.ok, true);
  assert.equal(custom.holdId, 'my-hold');
});

test('planFreezeHoldInsert: split math, segments and ripple push', () => {
  const state = deepFreeze(makeState());
  const beforeSnapshot = JSON.stringify(state);
  const plan = planFreezeHoldInsert(state, {
    clipId: 'a',
    at: 30,
    durationFrames: 20,
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.status, 'applied');
  const change = plan.change;
  assert.equal(change.type, 'insertHold');
  assert.equal(change.holdId, 'a:hold:1');
  assert.equal(change.position, FREEZE_HOLD_POSITIONS.INSIDE);
  assert.equal(change.isBoundary, false);
  assert.equal(change.sourceFrame, 130);
  assert.equal(change.delta, 20);
  assert.deepEqual(change.split, {
    beforeFrames: 30,
    holdFrames: 20,
    afterFrames: 30,
    timelineBeforeFrames: 30,
    timelineAfterFrames: 30,
    previousTimelineDuration: 60,
    newTimelineDuration: 80,
  });
  assert.deepEqual(change.segments, [
    {
      kind: 'source',
      timelineStart: 0,
      timelineEnd: 30,
      durationFrames: 30,
      sourceIn: 100,
      sourceOut: 130,
    },
    {
      kind: 'hold',
      timelineStart: 30,
      timelineEnd: 50,
      durationFrames: 20,
      sourceFrame: 130,
      holdId: 'a:hold:1',
      at: 30,
    },
    {
      kind: 'source',
      timelineStart: 50,
      timelineEnd: 80,
      durationFrames: 30,
      sourceIn: 130,
      sourceOut: 160,
    },
  ]);
  assert.deepEqual(change.pushed, [
    { clipId: 'b', trackId: 'v1', fromStart: 90, toStart: 110, delta: 20 },
    { clipId: 'c', trackId: 'v1', fromStart: 130, toStart: 150, delta: 20 },
  ]);
  assert.deepEqual(change.skipped, []);
  assert.deepEqual(startsOf(plan.nextState), [
    ['a', 0],
    ['b', 110],
    ['c', 150],
  ]);
  // other track untouched
  assert.deepEqual(startsOf(plan.nextState, 'v2'), [['m1', 0]]);
  // input state not mutated
  assert.equal(JSON.stringify(state), beforeSnapshot);
});

test('planFreezeHoldInsert: start and end boundary splits', () => {
  const state = makeState();
  const startPlan = planFreezeHoldInsert(state, {
    clipId: 'a',
    at: 0,
    durationFrames: 10,
  });
  assert.equal(startPlan.ok, true);
  assert.equal(startPlan.change.position, FREEZE_HOLD_POSITIONS.START);
  assert.equal(startPlan.change.split.beforeFrames, 0);
  assert.equal(startPlan.change.split.timelineBeforeFrames, 0);
  assert.equal(startPlan.change.segments.length, 2);
  assert.equal(startPlan.change.segments[0].kind, 'hold');
  assert.equal(startPlan.change.segments[0].timelineStart, 0);
  assert.equal(startPlan.change.segments[0].timelineEnd, 10);
  assert.equal(startPlan.change.segments[1].kind, 'source');
  assert.equal(startPlan.change.segments[1].sourceIn, 100);
  assert.equal(startPlan.change.segments[1].timelineStart, 10);
  assert.equal(startPlan.change.segments[1].timelineEnd, 70);

  const endPlan = planFreezeHoldInsert(state, {
    clipId: 'a',
    at: 60,
    durationFrames: 10,
  });
  assert.equal(endPlan.ok, true);
  assert.equal(endPlan.change.position, FREEZE_HOLD_POSITIONS.END);
  assert.equal(endPlan.change.sourceFrame, 159);
  assert.equal(endPlan.change.split.afterFrames, 0);
  assert.equal(endPlan.change.split.timelineAfterFrames, 0);
  assert.equal(endPlan.change.segments.length, 2);
  assert.equal(endPlan.change.segments[0].kind, 'source');
  assert.equal(endPlan.change.segments[0].timelineEnd, 60);
  assert.equal(endPlan.change.segments[1].kind, 'hold');
  assert.equal(endPlan.change.segments[1].timelineStart, 60);
  assert.equal(endPlan.change.segments[1].timelineEnd, 70);
  assert.equal(endPlan.change.segments[1].sourceFrame, 159);
});

test('keep-gap insert: fits existing gap without pushing, exact adjacency allowed', () => {
  const state = makeState();
  const exact = insertFreezeHold(state, {
    clipId: 'a',
    at: 30,
    durationFrames: 30,
    mode: FREEZE_HOLD_MODES.KEEP_GAP,
  });
  assert.equal(exact.ok, true);
  assert.deepEqual(exact.change.pushed, []);
  assert.deepEqual(startsOf(exact.state), [
    ['a', 0],
    ['b', 90],
    ['c', 130],
  ]);
  assert.equal(getFreezeHoldTimelineDuration(getFreezeHoldClip(exact.state, 'a').clip), 90);
});

test('keep-gap insert: blocks with OVERLAP and returns original state', () => {
  const state = deepFreeze(makeState());
  const result = insertFreezeHold(state, {
    clipId: 'a',
    at: 30,
    durationFrames: 31,
    mode: FREEZE_HOLD_MODES.KEEP_GAP,
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'blocked');
  assert.equal(result.blocked.code, FREEZE_HOLD_BLOCK_REASONS.OVERLAP);
  assert.equal(result.state, state);
  assert.deepEqual(result.blocked.overlaps, [
    { trackId: 'v1', clipIds: ['a', 'b'], overlapStart: 90, overlapEnd: 91 },
  ]);
  // change still previews the intended split for the UI
  assert.equal(result.change.split.newTimelineDuration, 91);
});

test('ripple insert: locked following clip is skipped and overlap is still guarded', () => {
  const state = createFreezeHoldState({
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'a', start: 0, duration: 60 },
          { id: 'b', start: 90, duration: 30, locked: true },
          { id: 'c', start: 130, duration: 20 },
        ],
      },
    ],
  });
  const ok = insertFreezeHold(state, { clipId: 'a', at: 10, durationFrames: 20 });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.change.pushed, [
    { clipId: 'c', trackId: 'v1', fromStart: 130, toStart: 150, delta: 20 },
  ]);
  assert.deepEqual(ok.change.skipped, [
    { clipId: 'b', trackId: 'v1', reason: 'locked-clip' },
  ]);

  const blockedResult = insertFreezeHold(state, {
    clipId: 'a',
    at: 10,
    durationFrames: 50,
  });
  assert.equal(blockedResult.ok, false);
  assert.equal(blockedResult.blocked.code, FREEZE_HOLD_BLOCK_REASONS.OVERLAP);
  assert.equal(blockedResult.state, state);
});

test('planFreezeHoldInsert: command mode override does not change state.mode', () => {
  const state = makeState();
  const plan = planFreezeHoldInsert(state, {
    clipId: 'a',
    at: 30,
    durationFrames: 20,
    mode: FREEZE_HOLD_MODES.KEEP_GAP,
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.change.mode, FREEZE_HOLD_MODES.KEEP_GAP);
  assert.equal(plan.nextState.mode, FREEZE_HOLD_MODES.RIPPLE);
  assert.deepEqual(plan.change.pushed, []);
  assert.equal(canInsertFreezeHold(state, {
    clipId: 'a',
    at: 30,
    durationFrames: 20,
    mode: FREEZE_HOLD_MODES.KEEP_GAP,
  }).ok, true);
});

test('multiple holds on one clip: segments, duration change and partial release', () => {
  const state = makeState();
  const first = insertFreezeHold(state, {
    clipId: 'a',
    at: 10,
    durationFrames: 5,
  });
  assert.equal(first.ok, true);
  const second = insertFreezeHold(first.state, {
    clipId: 'a',
    at: 30,
    durationFrames: 7,
  });
  assert.equal(second.ok, true);
  assert.equal(second.change.holdId, 'a:hold:2');
  const clip = getFreezeHoldClip(second.state, 'a').clip;
  assert.equal(clip.holds.length, 2);
  assert.equal(getFreezeHoldTimelineDuration(clip), 72);
  assert.deepEqual(
    computeFreezeHoldSegments(clip).map((segment) => [
      segment.kind,
      segment.timelineStart,
      segment.timelineEnd,
      segment.durationFrames,
    ]),
    [
      ['source', 0, 10, 10],
      ['hold', 10, 15, 5],
      ['source', 15, 35, 20],
      ['hold', 35, 42, 7],
      ['source', 42, 72, 30],
    ],
  );
  // ambiguous hold id on duration change
  const ambiguous = setFreezeHoldDuration(second.state, {
    clipId: 'a',
    durationFrames: 9,
  });
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.blocked.code, FREEZE_HOLD_BLOCK_REASONS.HOLD_ID_REQUIRED);
  assert.deepEqual(ambiguous.blocked.holdIds, ['a:hold:1', 'a:hold:2']);

  // change second hold only
  const changed = setFreezeHoldDuration(second.state, {
    clipId: 'a',
    holdId: 'a:hold:2',
    durationFrames: 12,
  });
  assert.equal(changed.ok, true);
  assert.equal(changed.change.delta, 5);
  assert.equal(changed.change.previousDurationFrames, 7);
  assert.equal(changed.change.durationFrames, 12);
  const changedClip = getFreezeHoldClip(changed.state, 'a').clip;
  assert.equal(getFreezeHoldTimelineDuration(changedClip), 77);
  assert.equal(changedClip.holds.find((hold) => hold.id === 'a:hold:1').durationFrames, 5);
  assert.equal(changedClip.holds.find((hold) => hold.id === 'a:hold:2').durationFrames, 12);
  // ripple pushed following clips by +5 on top of the existing +17 shift
  assert.deepEqual(startsOf(changed.state), [
    ['a', 0],
    ['b', 107],
    ['c', 147],
  ]);

  // release first hold: clip not fully restored yet
  const partial = releaseFreezeHold(changed.state, {
    clipId: 'a',
    holdId: 'a:hold:1',
  });
  assert.equal(partial.ok, true);
  assert.equal(partial.change.releasedDurationFrames, 5);
  assert.equal(partial.change.delta, -5);
  assert.equal(partial.change.restored.holdsRemaining, 1);
  assert.equal(partial.change.restored.fullyRestored, false);
  assert.equal(partial.change.restored.originalDurationFrames, 60);
  assert.equal(partial.change.restored.restoredTimelineDuration, 72);
  assert.deepEqual(startsOf(partial.state), [
    ['a', 0],
    ['b', 102],
    ['c', 142],
  ]);

  // release remaining hold: original clip fully restored
  const full = releaseFreezeHold(partial.state, { clipId: 'a' });
  assert.equal(full.ok, true);
  assert.equal(full.change.restored.holdsRemaining, 0);
  assert.equal(full.change.restored.fullyRestored, true);
  assert.equal(full.change.restored.restoredTimelineDuration, 60);
  assert.equal(full.change.segments.length, 1);
  assert.equal(full.change.segments[0].kind, 'source');
  assert.equal(full.change.segments[0].timelineStart, 0);
  assert.equal(full.change.segments[0].timelineEnd, 60);
  assert.deepEqual(startsOf(full.state), [
    ['a', 0],
    ['b', 90],
    ['c', 130],
  ]);
  assert.equal(getFreezeHoldBadge(getFreezeHoldClip(full.state, 'a').clip).visible, false);
  assert.equal(JSON.stringify(full.state), JSON.stringify(state));
});

test('setFreezeHoldDuration: grow and shrink with ripple push/pull', () => {
  const state = makeState();
  const inserted = insertFreezeHold(state, {
    clipId: 'a',
    at: 30,
    durationFrames: 20,
  });
  assert.equal(inserted.ok, true);
  assert.deepEqual(startsOf(inserted.state), [
    ['a', 0],
    ['b', 110],
    ['c', 150],
  ]);

  const grown = setFreezeHoldDuration(inserted.state, {
    clipId: 'a',
    durationFrames: 35,
  });
  assert.equal(grown.ok, true);
  assert.equal(grown.change.delta, 15);
  assert.equal(grown.change.newTimelineDuration, 95);
  assert.deepEqual(grown.change.pushed, [
    { clipId: 'b', trackId: 'v1', fromStart: 110, toStart: 125, delta: 15 },
    { clipId: 'c', trackId: 'v1', fromStart: 150, toStart: 165, delta: 15 },
  ]);
  assert.deepEqual(startsOf(grown.state), [
    ['a', 0],
    ['b', 125],
    ['c', 165],
  ]);
  assert.equal(
    grown.change.segments.find((segment) => segment.kind === 'hold').durationFrames,
    35,
  );

  const shrunk = setFreezeHoldDuration(grown.state, {
    clipId: 'a',
    durationFrames: 5,
  });
  assert.equal(shrunk.ok, true);
  assert.equal(shrunk.change.delta, -30);
  assert.equal(shrunk.change.newTimelineDuration, 65);
  assert.deepEqual(startsOf(shrunk.state), [
    ['a', 0],
    ['b', 95],
    ['c', 135],
  ]);
  assert.deepEqual(shrunk.change.pushed, [
    { clipId: 'b', trackId: 'v1', fromStart: 125, toStart: 95, delta: -30 },
    { clipId: 'c', trackId: 'v1', fromStart: 165, toStart: 135, delta: -30 },
  ]);

  // noop when the duration is unchanged
  const noop = setFreezeHoldDuration(shrunk.state, {
    clipId: 'a',
    durationFrames: 5,
  });
  assert.equal(noop.ok, true);
  assert.equal(noop.status, 'noop');
  assert.equal(noop.change.delta, 0);
  assert.equal(noop.state, shrunk.state);
});

test('setFreezeHoldDuration: keep-gap grow blocks on overlap, shrink is free', () => {
  const state = makeState();
  const inserted = insertFreezeHold(state, {
    clipId: 'a',
    at: 30,
    durationFrames: 20,
    mode: FREEZE_HOLD_MODES.KEEP_GAP,
  });
  assert.equal(inserted.ok, true);
  const blockedGrow = setFreezeHoldDuration(inserted.state, {
    clipId: 'a',
    durationFrames: 40,
    mode: FREEZE_HOLD_MODES.KEEP_GAP,
  });
  assert.equal(blockedGrow.ok, false);
  assert.equal(blockedGrow.blocked.code, FREEZE_HOLD_BLOCK_REASONS.OVERLAP);
  assert.equal(blockedGrow.state, inserted.state);
  assert.equal(blockedGrow.change.delta, 20);

  const grownRipple = setFreezeHoldDuration(inserted.state, {
    clipId: 'a',
    durationFrames: 40,
    mode: FREEZE_HOLD_MODES.RIPPLE,
  });
  assert.equal(grownRipple.ok, true);
  assert.deepEqual(startsOf(grownRipple.state), [
    ['a', 0],
    ['b', 110],
    ['c', 150],
  ]);

  const shrunkKeepGap = setFreezeHoldDuration(inserted.state, {
    clipId: 'a',
    durationFrames: 5,
    mode: FREEZE_HOLD_MODES.KEEP_GAP,
  });
  assert.equal(shrunkKeepGap.ok, true);
  assert.deepEqual(startsOf(shrunkKeepGap.state), [
    ['a', 0],
    ['b', 90],
    ['c', 130],
  ]);
  assert.equal(shrunkKeepGap.change.newTimelineDuration, 65);
});

test('setFreezeHoldDuration: validation, hold resolution and locked clips', () => {
  const state = makeState();
  const inserted = insertFreezeHold(state, {
    clipId: 'a',
    at: 30,
    durationFrames: 20,
  });
  const code = (st, command, expected) => {
    const result = setFreezeHoldDuration(st, command);
    assert.equal(result.ok, false);
    assert.equal(result.blocked.code, expected);
  };
  code(state, { clipId: 'a', durationFrames: 10 }, FREEZE_HOLD_BLOCK_REASONS.HOLD_NOT_FOUND);
  code(inserted.state, { clipId: 'a', durationFrames: 0 }, FREEZE_HOLD_BLOCK_REASONS.INVALID_HOLD_DURATION);
  code(
    inserted.state,
    { clipId: 'a', durationFrames: MAX_FREEZE_HOLD_FRAMES + 1 },
    FREEZE_HOLD_BLOCK_REASONS.INVALID_HOLD_DURATION,
  );
  code(
    inserted.state,
    { clipId: 'a', durationFrames: 10, holdId: 'nope' },
    FREEZE_HOLD_BLOCK_REASONS.HOLD_NOT_FOUND,
  );
  code(
    inserted.state,
    { clipId: 'a', durationFrames: 10, holdId: '' },
    FREEZE_HOLD_BLOCK_REASONS.INVALID_HOLD_ID,
  );
  code(
    inserted.state,
    { clipId: 'a', durationFrames: 10, mode: 'zip' },
    FREEZE_HOLD_BLOCK_REASONS.INVALID_MODE,
  );
  code(
    inserted.state,
    { clipId: 'missing', durationFrames: 10 },
    FREEZE_HOLD_BLOCK_REASONS.CLIP_NOT_FOUND,
  );
  assert.equal(setFreezeHoldDuration(null, { clipId: 'a', durationFrames: 1 }).blocked.code, FREEZE_HOLD_BLOCK_REASONS.INVALID_STATE);
  assert.equal(setFreezeHoldDuration(inserted.state, null).blocked.code, FREEZE_HOLD_BLOCK_REASONS.INVALID_COMMAND);

  const lockedState = createFreezeHoldState({
    tracks: [
      {
        id: 'v1',
        clips: [
          {
            id: 'a',
            start: 0,
            duration: 60,
            locked: true,
            holds: [{ id: 'h1', at: 10, durationFrames: 5 }],
          },
        ],
      },
    ],
  });
  code(
    lockedState,
    { clipId: 'a', durationFrames: 10 },
    FREEZE_HOLD_BLOCK_REASONS.LOCKED_CLIP,
  );
});

test('releaseFreezeHold: keep-gap leaves following clips, ripple pulls them back', () => {
  const state = makeState();
  const keepGap = insertFreezeHold(state, {
    clipId: 'a',
    at: 30,
    durationFrames: 20,
    mode: FREEZE_HOLD_MODES.KEEP_GAP,
  });
  assert.equal(keepGap.ok, true);
  const released = releaseFreezeHold(keepGap.state, {
    clipId: 'a',
    mode: FREEZE_HOLD_MODES.KEEP_GAP,
  });
  assert.equal(released.ok, true);
  assert.deepEqual(released.change.pushed, []);
  assert.equal(released.change.restored.fullyRestored, true);
  assert.deepEqual(startsOf(released.state), [
    ['a', 0],
    ['b', 90],
    ['c', 130],
  ]);

  const ripple = insertFreezeHold(state, {
    clipId: 'a',
    at: 30,
    durationFrames: 20,
  });
  const rippleReleased = releaseFreezeHold(ripple.state, { clipId: 'a' });
  assert.equal(rippleReleased.ok, true);
  assert.deepEqual(rippleReleased.change.pushed, [
    { clipId: 'b', trackId: 'v1', fromStart: 110, toStart: 90, delta: -20 },
    { clipId: 'c', trackId: 'v1', fromStart: 150, toStart: 130, delta: -20 },
  ]);
  assert.equal(rippleReleased.change.restored.fullyRestored, true);
  assert.equal(JSON.stringify(rippleReleased.state), JSON.stringify(state));

  // release errors
  assert.equal(
    releaseFreezeHold(state, { clipId: 'a' }).blocked.code,
    FREEZE_HOLD_BLOCK_REASONS.HOLD_NOT_FOUND,
  );
  assert.equal(
    releaseFreezeHold(ripple.state, { clipId: 'a', holdId: 'missing' }).blocked.code,
    FREEZE_HOLD_BLOCK_REASONS.HOLD_NOT_FOUND,
  );
  assert.equal(
    releaseFreezeHold(null, { clipId: 'a' }).blocked.code,
    FREEZE_HOLD_BLOCK_REASONS.INVALID_STATE,
  );
  assert.equal(
    releaseFreezeHold(ripple.state, null).blocked.code,
    FREEZE_HOLD_BLOCK_REASONS.INVALID_COMMAND,
  );
});

test('release then re-insert at the same frame is allowed', () => {
  const state = makeState();
  const inserted = insertFreezeHold(state, {
    clipId: 'a',
    at: 30,
    durationFrames: 20,
  });
  const released = releaseFreezeHold(inserted.state, { clipId: 'a' });
  assert.equal(released.ok, true);
  const reinserted = insertFreezeHold(released.state, {
    clipId: 'a',
    at: 30,
    durationFrames: 12,
  });
  assert.equal(reinserted.ok, true);
  assert.equal(reinserted.change.holdId, 'a:hold:1');
  assert.equal(reinserted.change.split.holdFrames, 12);
  assert.deepEqual(startsOf(reinserted.state), [
    ['a', 0],
    ['b', 102],
    ['c', 142],
  ]);
});

test('setFreezeHoldMode and executeFreezeHoldCommand dispatch', () => {
  const state = makeState();
  const setMode = executeFreezeHoldCommand(state, {
    type: 'setMode',
    mode: FREEZE_HOLD_MODES.KEEP_GAP,
  });
  assert.equal(setMode.ok, true);
  assert.equal(setMode.state.mode, FREEZE_HOLD_MODES.KEEP_GAP);
  assert.equal(setMode.change.previousMode, FREEZE_HOLD_MODES.RIPPLE);

  // insert without command.mode uses the stored keep-gap mode
  const inserted = executeFreezeHoldCommand(setMode.state, {
    type: 'insertHold',
    clipId: 'a',
    at: 30,
    durationFrames: 20,
  });
  assert.equal(inserted.ok, true);
  assert.equal(inserted.change.mode, FREEZE_HOLD_MODES.KEEP_GAP);
  assert.deepEqual(inserted.change.pushed, []);

  const toggled = executeFreezeHoldCommand(inserted.state, { type: 'toggleMode' });
  assert.equal(toggled.ok, true);
  assert.equal(toggled.state.mode, FREEZE_HOLD_MODES.RIPPLE);

  const noop = executeFreezeHoldCommand(toggled.state, {
    type: 'setMode',
    mode: FREEZE_HOLD_MODES.RIPPLE,
  });
  assert.equal(noop.ok, true);
  assert.equal(noop.status, 'noop');
  assert.equal(noop.state, toggled.state);

  const badMode = executeFreezeHoldCommand(state, { type: 'setMode', mode: 'nope' });
  assert.equal(badMode.ok, false);
  assert.equal(badMode.blocked.code, FREEZE_HOLD_BLOCK_REASONS.INVALID_MODE);

  const unknown = executeFreezeHoldCommand(state, { type: 'explode' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.blocked.code, FREEZE_HOLD_BLOCK_REASONS.UNKNOWN_COMMAND);

  const notObject = executeFreezeHoldCommand(state, 'insert');
  assert.equal(notObject.ok, false);
  assert.equal(notObject.blocked.code, FREEZE_HOLD_BLOCK_REASONS.INVALID_COMMAND);

  assert.equal(setFreezeHoldMode(state, 'nope').blocked.code, FREEZE_HOLD_BLOCK_REASONS.INVALID_MODE);
  assert.equal(setFreezeHoldMode(null, 'ripple').blocked.code, FREEZE_HOLD_BLOCK_REASONS.INVALID_STATE);
});

test('runFreezeHoldRecipe: applies AI/API commands through the same transitions', () => {
  const state = makeState();
  const recipe = runFreezeHoldRecipe(state, [
    { type: 'insertHold', clipId: 'a', at: 30, durationFrames: 20, audioPolicy: 'keep' },
    { type: 'setHoldDuration', clipId: 'a', durationFrames: 25 },
    { type: 'releaseHold', clipId: 'a' },
  ]);
  assert.equal(recipe.ok, true);
  assert.equal(recipe.blocked, null);
  assert.equal(recipe.results.length, 3);
  assert.deepEqual(recipe.results.map((result) => result.ok), [true, true, true]);
  assert.equal(recipe.results[0].change.audio.action, 'keep');
  assert.equal(recipe.results[1].change.delta, 5);
  assert.equal(recipe.results[2].change.restored.fullyRestored, true);
  assert.equal(JSON.stringify(recipe.state), JSON.stringify(state));

  const failed = runFreezeHoldRecipe(state, [
    { type: 'insertHold', clipId: 'a', at: 99, durationFrames: 10 },
    { type: 'insertHold', clipId: 'b', at: 10, durationFrames: 10 },
  ]);
  assert.equal(failed.ok, false);
  assert.equal(failed.results[0].ok, false);
  assert.equal(failed.results[0].blocked.code, FREEZE_HOLD_BLOCK_REASONS.OUT_OF_RANGE);
  // second step still runs against the unchanged state
  assert.equal(failed.results[1].ok, true);
  assert.deepEqual(startsOf(failed.state), [
    ['a', 0],
    ['b', 90],
    ['c', 140],
  ]);

  const invalid = runFreezeHoldRecipe(state, 'not-an-array');
  assert.equal(invalid.ok, false);
  assert.equal(invalid.blocked.code, FREEZE_HOLD_BLOCK_REASONS.INVALID_RECIPE);
  assert.equal(invalid.state, state);
  assert.deepEqual(invalid.results, []);
});

test('getFreezeHoldBadge: icon-only badge reflects holds and restoration', () => {
  const state = makeState();
  const initialBadge = getFreezeHoldBadge(getFreezeHoldClip(state, 'a').clip);
  assert.deepEqual(initialBadge, {
    visible: false,
    icon: 'freeze-hold',
    count: 0,
    holdFrames: 0,
    holdIds: [],
  });
  const inserted = insertFreezeHold(state, {
    clipId: 'a',
    at: 30,
    durationFrames: 20,
  });
  const inserted2 = insertFreezeHold(inserted.state, {
    clipId: 'a',
    at: 10,
    durationFrames: 5,
  });
  const badge = getFreezeHoldBadge(getFreezeHoldClip(inserted2.state, 'a').clip);
  assert.deepEqual(badge, {
    visible: true,
    icon: 'freeze-hold',
    count: 2,
    holdFrames: 25,
    holdIds: ['a:hold:2', 'a:hold:1'],
  });
  const released = releaseFreezeHold(
    releaseFreezeHold(inserted2.state, { clipId: 'a', holdId: 'a:hold:1' }).state,
    { clipId: 'a' },
  );
  assert.equal(getFreezeHoldBadge(getFreezeHoldClip(released.state, 'a').clip).visible, false);
  assert.throws(() => getFreezeHoldBadge(null), TypeError);
});

test('computeFreezeHoldSegments / getFreezeHoldTimelineDuration direct helpers', () => {
  const clip = {
    id: 'x',
    start: 10,
    duration: 20,
    sourceIn: 50,
    holds: [
      { id: 'h-end', at: 20, durationFrames: 4 },
      { id: 'h-start', at: 0, durationFrames: 2 },
    ],
  };
  assert.equal(getFreezeHoldTimelineDuration(clip), 26);
  const segments = computeFreezeHoldSegments(clip);
  assert.deepEqual(
    segments.map((segment) => [
      segment.kind,
      segment.timelineStart,
      segment.timelineEnd,
      segment.sourceFrame ?? null,
    ]),
    [
      ['hold', 10, 12, 50],
      ['source', 12, 32, null],
      ['hold', 32, 36, 69],
    ],
  );
  assert.equal(segments[1].sourceIn, 50);
  assert.equal(segments[1].sourceOut, 70);
  assert.throws(() => getFreezeHoldTimelineDuration({ start: 0, duration: 0 }), RangeError);
  assert.throws(() => computeFreezeHoldSegments({ start: 0, duration: 10, holds: [{ id: 'h', at: 11, durationFrames: 1 }] }), RangeError);
});

test('serialize / deserialize round-trip and corrupt input handling', () => {
  const state = makeState();
  const inserted = insertFreezeHold(state, {
    clipId: 'a',
    at: 30,
    durationFrames: 20,
    audioPolicy: 'keep',
  });
  assert.equal(inserted.ok, true);
  const text = serializeFreezeHoldState(inserted.state);
  const restored = deserializeFreezeHoldState(text);
  assert.deepEqual(restored, inserted.state);
  assert.equal(deserializeFreezeHoldState(inserted.state).tracks.length, 2);
  assert.equal(deserializeFreezeHoldState('{oops'), null);
  assert.equal(deserializeFreezeHoldState('null'), null);
  assert.equal(deserializeFreezeHoldState(JSON.stringify({ version: 99, tracks: [] })), null);
  assert.equal(
    deserializeFreezeHoldState(
      JSON.stringify({
        version: FREEZE_HOLD_VERSION,
        tracks: [{ id: 'v1', clips: [{ id: 'a', start: 0, duration: 0 }] }],
      }),
    ),
    null,
  );
  // serialize normalizes input
  const raw = JSON.parse(serializeFreezeHoldState({ tracks: [] }));
  assert.equal(raw.version, FREEZE_HOLD_VERSION);
  assert.equal(raw.fps, DEFAULT_FREEZE_HOLD_FPS);
  assert.equal(raw.mode, FREEZE_HOLD_MODES.RIPPLE);
  assert.deepEqual(raw.tracks, []);
});

test('immutability: frozen input states are never mutated by any transition', () => {
  const state = deepFreeze(makeState());
  const snapshot = JSON.stringify(state);
  const inserted = insertFreezeHold(state, {
    clipId: 'a',
    at: 30,
    durationFrames: 20,
  });
  assert.equal(inserted.ok, true);
  const changed = setFreezeHoldDuration(inserted.state, {
    clipId: 'a',
    durationFrames: 30,
  });
  assert.equal(changed.ok, true);
  const released = releaseFreezeHold(changed.state, { clipId: 'a' });
  assert.equal(released.ok, true);
  const mode = setFreezeHoldMode(state, FREEZE_HOLD_MODES.KEEP_GAP);
  assert.equal(mode.ok, true);
  const recipe = runFreezeHoldRecipe(state, [
    { type: 'insertHold', clipId: 'a', at: 0, durationFrames: 5 },
    { type: 'setHoldDuration', clipId: 'a', durationFrames: 10 },
    { type: 'releaseHold', clipId: 'a' },
  ]);
  assert.equal(recipe.ok, true);
  assert.equal(JSON.stringify(state), snapshot);
  assert.equal(JSON.stringify(recipe.state), snapshot);
});
