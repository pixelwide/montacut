import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLIP_DURATION_INPUT_VERSION,
  DEFAULT_FPS,
  DURATION_INPUT_FORMATS,
  DURATION_INPUT_REASONS,
  ANCHOR_MODES,
  OVERLAP_POLICIES,
  DURATION_BLOCK_REASONS,
  CLAMP_REASONS,
  parseDurationInput,
  formatDurationTimecode,
  createClipDurationState,
  normalizeClipDurationState,
  getDurationTrack,
  getDurationClip,
  planClipDurationChange,
  changeClipDuration,
  applyDurationTransition,
  setDurationAnchorMode,
  setDurationOverlapPolicy,
  canUndoClipDuration,
  getClipDurationHistory,
  undoClipDuration,
  applyDurationBatch,
  applyDurationToSelection,
  executeDurationInputCommand,
  runDurationInputRecipe,
  serializeClipDurationState,
  deserializeClipDurationState,
} from '../src/modules/clip-duration-numeric-input.mjs';

const FPS = 30;

function makeState(extra = {}) {
  return createClipDurationState({
    fps: FPS,
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'a', start: 0, duration: 2, sourceStart: 0, sourceDuration: 10 },
          { id: 'b', start: 3, duration: 2, sourceStart: 0, sourceDuration: 10 },
          { id: 'c', start: 6, duration: 2, sourceStart: 0, sourceDuration: 10 },
        ],
      },
    ],
    ...extra,
  });
}

function clipMap(state, trackId = 'v1') {
  return Object.fromEntries(
    getDurationTrack(state, trackId).clips.map((clip) => [
      clip.id,
      {
        startFrames: Math.round(clip.start * state.fps),
        durationFrames: Math.round(clip.duration * state.fps),
        sourceStartFrames: Math.round(clip.sourceStart * state.fps),
        sourceEndFrames: Math.round((clip.sourceStart + clip.duration) * state.fps),
      },
    ]),
  );
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

test('parseDurationInput: seconds (decimal/integer/suffix/number)', () => {
  const decimal = parseDurationInput('1.5', { fps: FPS });
  assert.equal(decimal.ok, true);
  assert.equal(decimal.reason, null);
  assert.equal(decimal.format, DURATION_INPUT_FORMATS.SECONDS);
  assert.equal(decimal.frames, 45);
  assert.equal(decimal.seconds, 1.5);
  assert.equal(decimal.timecode, '00:00:01:15');
  assert.equal(decimal.normalized, '1.5s');
  assert.equal(decimal.snapped, false);

  const suffix = parseDurationInput('2.5s', { fps: FPS });
  assert.equal(suffix.ok, true);
  assert.equal(suffix.format, DURATION_INPUT_FORMATS.SECONDS);
  assert.equal(suffix.frames, 75);

  const numeric = parseDurationInput(2.5, { fps: FPS });
  assert.equal(numeric.ok, true);
  assert.equal(numeric.frames, 75);

  const explicit = parseDurationInput('1.5', {
    fps: FPS,
    format: DURATION_INPUT_FORMATS.SECONDS,
  });
  assert.equal(explicit.ok, true);
  assert.equal(explicit.frames, 45);

  const snapped = parseDurationInput('1.55', { fps: FPS });
  assert.equal(snapped.ok, true);
  assert.equal(snapped.frames, 47); // 46.5 -> 47 (round)
  assert.equal(snapped.snapped, true);
});

test('parseDurationInput: frames (suffix/explicit/number/zero)', () => {
  const suffix = parseDurationInput('45f', { fps: FPS });
  assert.equal(suffix.ok, true);
  assert.equal(suffix.format, DURATION_INPUT_FORMATS.FRAMES);
  assert.equal(suffix.frames, 45);
  assert.equal(suffix.seconds, 1.5);
  assert.equal(suffix.normalized, '45f');

  const explicit = parseDurationInput('45', {
    fps: FPS,
    format: DURATION_INPUT_FORMATS.FRAMES,
  });
  assert.equal(explicit.ok, true);
  assert.equal(explicit.frames, 45);

  const numeric = parseDurationInput(12, {
    fps: FPS,
    format: DURATION_INPUT_FORMATS.FRAMES,
  });
  assert.equal(numeric.ok, true);
  assert.equal(numeric.frames, 12);

  const zero = parseDurationInput('0f', { fps: FPS });
  assert.equal(zero.ok, true);
  assert.equal(zero.frames, 0);
  assert.equal(zero.normalized, '0f');
});

test('parseDurationInput: timecode HH:MM:SS:FF', () => {
  const tc = parseDurationInput('00:00:01:15', { fps: FPS });
  assert.equal(tc.ok, true);
  assert.equal(tc.format, DURATION_INPUT_FORMATS.TIMECODE);
  assert.equal(tc.frames, 45);
  assert.equal(tc.seconds, 1.5);
  assert.equal(tc.timecode, '00:00:01:15');
  assert.equal(tc.normalized, '00:00:01:15');

  const long = parseDurationInput('01:02:03:04', { fps: 24 });
  assert.equal(long.ok, true);
  assert.equal(long.frames, (3600 + 2 * 60 + 3) * 24 + 4);
  assert.equal(long.timecode, '01:02:03:04');

  const explicit = parseDurationInput('00:00:00:05', {
    fps: FPS,
    format: DURATION_INPUT_FORMATS.TIMECODE,
  });
  assert.equal(explicit.ok, true);
  assert.equal(explicit.frames, 5);
});

test('parseDurationInput: invalid input returns specific rejection reasons', () => {
  const empty = parseDurationInput('', { fps: FPS });
  assert.equal(empty.ok, false);
  assert.equal(empty.reason, DURATION_INPUT_REASONS.EMPTY_INPUT);

  const notNumber = parseDurationInput('abc', { fps: FPS });
  assert.equal(notNumber.ok, false);
  assert.equal(notNumber.reason, DURATION_INPUT_REASONS.NOT_A_NUMBER);

  const negative = parseDurationInput('-1', { fps: FPS });
  assert.equal(negative.ok, false);
  assert.equal(negative.reason, DURATION_INPUT_REASONS.NEGATIVE_VALUE);

  const negativeFrames = parseDurationInput('-2f', { fps: FPS });
  assert.equal(negativeFrames.ok, false);
  assert.equal(negativeFrames.reason, DURATION_INPUT_REASONS.NEGATIVE_VALUE);

  const nonFinite = parseDurationInput(NaN, { fps: FPS });
  assert.equal(nonFinite.ok, false);
  assert.equal(nonFinite.reason, DURATION_INPUT_REASONS.NON_FINITE);

  const wrongType = parseDurationInput({}, { fps: FPS });
  assert.equal(wrongType.ok, false);
  assert.equal(wrongType.reason, DURATION_INPUT_REASONS.INVALID_INPUT_TYPE);

  const decimalFrames = parseDurationInput('45.5', {
    fps: FPS,
    format: DURATION_INPUT_FORMATS.FRAMES,
  });
  assert.equal(decimalFrames.ok, false);
  assert.equal(decimalFrames.reason, DURATION_INPUT_REASONS.INVALID_FRAME_COUNT);

  const badTimecode = parseDurationInput('1:2:3:4', { fps: FPS });
  assert.equal(badTimecode.ok, false);
  assert.equal(badTimecode.reason, DURATION_INPUT_REASONS.INVALID_TIMECODE);

  const badMinute = parseDurationInput('00:60:00:00', { fps: FPS });
  assert.equal(badMinute.ok, false);
  assert.equal(badMinute.reason, DURATION_INPUT_REASONS.INVALID_TIMECODE);

  const badFrame = parseDurationInput('00:00:01:30', { fps: FPS });
  assert.equal(badFrame.ok, false);
  assert.equal(badFrame.reason, DURATION_INPUT_REASONS.FRAME_OUT_OF_RANGE);

  const badFps = parseDurationInput('1s', { fps: 0 });
  assert.equal(badFps.ok, false);
  assert.equal(badFps.reason, DURATION_INPUT_REASONS.INVALID_FPS);

  const badFormat = parseDurationInput('1s', { fps: FPS, format: 'minutes' });
  assert.equal(badFormat.ok, false);
  assert.equal(badFormat.reason, DURATION_INPUT_REASONS.INVALID_FORMAT);

  const timecodeType = parseDurationInput(12, {
    fps: FPS,
    format: DURATION_INPUT_FORMATS.TIMECODE,
  });
  assert.equal(timecodeType.ok, false);
  assert.equal(timecodeType.reason, DURATION_INPUT_REASONS.INVALID_INPUT_TYPE);
});

test('formatDurationTimecode: round-trip and validation', () => {
  assert.equal(formatDurationTimecode(0, 30), '00:00:00:00');
  assert.equal(formatDurationTimecode(45, 30), '00:00:01:15');
  assert.equal(formatDurationTimecode(108000, 30), '01:00:00:00');
  assert.equal(formatDurationTimecode(24, 24), '00:00:01:00');
  assert.throws(() => formatDurationTimecode(-1, 30), RangeError);
  assert.throws(() => formatDurationTimecode(1.5, 30), RangeError);
  assert.throws(() => formatDurationTimecode(10, 0), RangeError);
});

// ---------------------------------------------------------------------------
// State model
// ---------------------------------------------------------------------------

test('createClipDurationState: defaults, sorting, validation', () => {
  const state = createClipDurationState({
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'b', start: 3, duration: 2 },
          { id: 'a', start: 0, duration: 2, sourceStart: 1, sourceDuration: 8 },
        ],
      },
    ],
  });
  assert.equal(state.version, CLIP_DURATION_INPUT_VERSION);
  assert.equal(state.fps, DEFAULT_FPS);
  assert.equal(state.anchorMode, ANCHOR_MODES.START);
  assert.equal(state.overlapPolicy, OVERLAP_POLICIES.KEEP_GAP);
  assert.deepEqual(state.history, []);
  assert.deepEqual(state.tracks[0].clips.map((clip) => clip.id), ['a', 'b']);
  const a = getDurationClip(state, 'a').clip;
  assert.equal(a.sourceStart, 1);
  assert.equal(a.sourceDuration, 8);
  const b = getDurationClip(state, 'b').clip;
  assert.equal(b.sourceStart, 0);
  assert.equal(b.sourceDuration, 2);
  assert.deepEqual(normalizeClipDurationState(state), state);

  assert.throws(() => createClipDurationState(null), TypeError);
  assert.throws(() => createClipDurationState({ fps: 0 }), RangeError);
  assert.throws(() => createClipDurationState({ anchorMode: 'middle' }), RangeError);
  assert.throws(() => createClipDurationState({ overlapPolicy: 'overwrite' }), RangeError);
  assert.throws(() => createClipDurationState({ tracks: 'x' }), TypeError);
  assert.throws(
    () =>
      createClipDurationState({
        tracks: [{ id: 'v1', clips: [{ id: 'a', start: -1, duration: 1 }] }],
      }),
    RangeError,
  );
  assert.throws(
    () =>
      createClipDurationState({
        tracks: [
          {
            id: 'v1',
            clips: [{ id: 'a', start: 0, duration: 4, sourceStart: 2, sourceDuration: 5 }],
          },
        ],
      }),
    RangeError,
  );
  assert.throws(
    () =>
      createClipDurationState({
        tracks: [
          { id: 'v1', clips: [{ id: 'a', start: 0, duration: 1 }] },
          { id: 'v2', clips: [{ id: 'a', start: 0, duration: 1 }] },
        ],
      }),
    RangeError,
  );
});

// ---------------------------------------------------------------------------
// Start-fixed / end-fixed interval math + clamp
// ---------------------------------------------------------------------------

test('start-fixed: timeline start and source in stay fixed, end extends', () => {
  const state = makeState();
  const result = changeClipDuration(state, {
    clipId: 'a',
    input: '2.5s',
    anchorMode: ANCHOR_MODES.START,
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'applied');
  assert.equal(result.blocked, null);
  const clips = clipMap(result.state);
  assert.deepEqual(clips.a, {
    startFrames: 0,
    durationFrames: 75,
    sourceStartFrames: 0,
    sourceEndFrames: 75,
  });
  assert.equal(result.change.anchorMode, ANCHOR_MODES.START);
  assert.equal(result.change.deltaFrames, 15);
  assert.equal(result.change.gapAfter.frames, 15); // b at 3s - a end 2.5s
  assert.equal(result.change.gapPreserved, false);
  assert.equal(result.change.clamp.clamped, false);
  // original state untouched
  assert.equal(clipMap(state).a.durationFrames, 60);
});

test('start-fixed: clamps to source range and minimum one frame', () => {
  const state = createClipDurationState({
    fps: FPS,
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 's', start: 1, duration: 2, sourceStart: 4, sourceDuration: 10 },
          { id: 'z', start: 8, duration: 2, sourceStart: 0, sourceDuration: 4 },
        ],
      },
    ],
  });
  const maxClamp = changeClipDuration(state, {
    clipId: 's',
    input: '20s',
    anchorMode: ANCHOR_MODES.START,
  });
  assert.equal(maxClamp.ok, true);
  assert.equal(maxClamp.change.appliedFrames, 180); // (10 - 4) * 30
  assert.equal(maxClamp.change.requestedFrames, 600);
  assert.equal(maxClamp.change.clamp.clamped, true);
  assert.deepEqual(maxClamp.change.clamp.reasons, [CLAMP_REASONS.SOURCE_RANGE]);
  assert.deepEqual(clipMap(maxClamp.state).s, {
    startFrames: 30,
    durationFrames: 180,
    sourceStartFrames: 120,
    sourceEndFrames: 300,
  });

  const minClamp = changeClipDuration(state, {
    clipId: 'z',
    input: '0f',
    anchorMode: ANCHOR_MODES.START,
  });
  assert.equal(minClamp.ok, true);
  assert.equal(minClamp.change.appliedFrames, 1);
  assert.equal(minClamp.change.clamp.clamped, true);
  assert.deepEqual(minClamp.change.clamp.reasons, [CLAMP_REASONS.MIN_DURATION]);
  assert.equal(clipMap(minClamp.state).z.durationFrames, 1);
  assert.equal(clipMap(minClamp.state).z.startFrames, 240);
});

test('end-fixed: timeline end and source out stay fixed, start/source in move', () => {
  const state = createClipDurationState({
    fps: FPS,
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'p', start: 0, duration: 2 },
          { id: 'd', start: 5, duration: 2, sourceStart: 3, sourceDuration: 10 },
          { id: 'next', start: 8, duration: 1 },
        ],
      },
    ],
  });
  const grow = changeClipDuration(state, {
    clipId: 'd',
    input: '3s',
    anchorMode: ANCHOR_MODES.END,
  });
  assert.equal(grow.ok, true);
  assert.equal(grow.status, 'applied');
  assert.deepEqual(clipMap(grow.state).d, {
    startFrames: 120, // end 7s - 3s = 4s
    durationFrames: 90,
    sourceStartFrames: 60, // sourceEnd 5s - 3s = 2s
    sourceEndFrames: 150,
  });
  assert.equal(grow.change.next.endFrames, 210);
  assert.equal(grow.change.next.sourceEndFrames, 150);
  assert.equal(grow.change.pushed.length, 0);
  assert.equal(grow.change.gapAfter.frames, 30); // next stays at 8s, d end 7s

  const shrink = changeClipDuration(state, {
    clipId: 'd',
    input: '1s',
    anchorMode: ANCHOR_MODES.END,
  });
  assert.equal(shrink.ok, true);
  assert.deepEqual(clipMap(shrink.state).d, {
    startFrames: 180,
    durationFrames: 30,
    sourceStartFrames: 120,
    sourceEndFrames: 150,
  });
});

test('end-fixed: clamps to timeline start and source range', () => {
  const state = createClipDurationState({
    fps: FPS,
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'e', start: 1, duration: 2, sourceStart: 5, sourceDuration: 10 },
          { id: 'f', start: 10, duration: 2, sourceStart: 1, sourceDuration: 10 },
        ],
      },
    ],
  });
  const timelineClamp = changeClipDuration(state, {
    clipId: 'e',
    input: '5s',
    anchorMode: ANCHOR_MODES.END,
  });
  assert.equal(timelineClamp.ok, true);
  assert.equal(timelineClamp.change.appliedFrames, 90); // timeline end 3s
  assert.deepEqual(timelineClamp.change.clamp.reasons, [CLAMP_REASONS.TIMELINE_START]);
  assert.deepEqual(clipMap(timelineClamp.state).e, {
    startFrames: 0,
    durationFrames: 90,
    sourceStartFrames: 120, // sourceEnd 7s - 3s = 4s
    sourceEndFrames: 210,
  });

  const sourceClamp = changeClipDuration(state, {
    clipId: 'f',
    input: '5s',
    anchorMode: ANCHOR_MODES.END,
  });
  assert.equal(sourceClamp.ok, true);
  assert.equal(sourceClamp.change.appliedFrames, 90); // source out 3s
  assert.deepEqual(sourceClamp.change.clamp.reasons, [CLAMP_REASONS.SOURCE_RANGE]);
  assert.deepEqual(clipMap(sourceClamp.state).f, {
    startFrames: 270, // end 12s - 3s = 9s
    durationFrames: 90,
    sourceStartFrames: 0,
    sourceEndFrames: 90,
  });
});

test('noop when the clamped result equals the current interval', () => {
  const state = makeState();
  const result = changeClipDuration(state, { clipId: 'a', input: '2s' });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'noop');
  assert.equal(result.state, state);
  assert.equal(result.change.clamp.clamped, false);
  assert.equal(canUndoClipDuration(result.state), false);
});

// ---------------------------------------------------------------------------
// Overlap / gap policy
// ---------------------------------------------------------------------------

test('keep-gap: trailing overlap blocks without overwriting and restores state', () => {
  const state = makeState();
  const result = changeClipDuration(state, {
    clipId: 'a',
    input: '3.5s',
    overlapPolicy: OVERLAP_POLICIES.KEEP_GAP,
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'blocked');
  assert.equal(result.state, state);
  assert.equal(result.blocked.code, DURATION_BLOCK_REASONS.OVERLAP);
  assert.equal(result.blocked.overlaps.length, 1);
  assert.deepEqual(result.blocked.overlaps[0].clipIds, ['a', 'b']);
  assert.equal(result.blocked.overlaps[0].overlapFrames, 15);
  assert.equal(result.change.gapAfter.frames, -15);
  assert.equal(result.change.gapAfter.clipId, 'b');
  // original untouched: b is not overwritten/moved
  assert.deepEqual(clipMap(state).b, {
    startFrames: 90,
    durationFrames: 60,
    sourceStartFrames: 0,
    sourceEndFrames: 60,
  });
  assert.equal(canUndoClipDuration(result.state), false);
});

test('keep-gap: exact adjacency is allowed and gap is reported', () => {
  const state = makeState();
  const result = changeClipDuration(state, { clipId: 'a', input: '3s' });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'applied');
  assert.equal(result.change.gapAfter.frames, 0);
  assert.equal(result.change.gapAfter.seconds, 0);
  assert.equal(result.change.gapPreserved, false);
});

test('push: trailing clips shift by delta and gaps are preserved', () => {
  const state = makeState();
  const grow = changeClipDuration(state, {
    clipId: 'a',
    input: '3.5s',
    overlapPolicy: OVERLAP_POLICIES.PUSH,
  });
  assert.equal(grow.ok, true);
  assert.equal(grow.status, 'applied');
  const clips = clipMap(grow.state);
  assert.equal(clips.a.durationFrames, 105);
  assert.equal(clips.b.startFrames, 135); // 90 + 45
  assert.equal(clips.c.startFrames, 225); // 180 + 45
  assert.deepEqual(
    grow.change.pushed.map((item) => [item.clipId, item.fromStartFrames, item.toStartFrames]),
    [
      ['b', 90, 135],
      ['c', 180, 225],
    ],
  );
  assert.equal(grow.change.gapAfter.frames, 30);
  assert.equal(grow.change.previousGapAfter.frames, 30);
  assert.equal(grow.change.gapPreserved, true);

  const shrink = changeClipDuration(grow.state, {
    clipId: 'a',
    input: '2s',
    overlapPolicy: OVERLAP_POLICIES.PUSH,
  });
  assert.equal(shrink.ok, true);
  const shrunk = clipMap(shrink.state);
  assert.equal(shrunk.a.durationFrames, 60);
  assert.equal(shrunk.b.startFrames, 90);
  assert.equal(shrunk.c.startFrames, 180);
  assert.equal(shrink.change.gapPreserved, true);
});

test('push: locked trailing clip blocks and leaves state untouched', () => {
  const state = createClipDurationState({
    fps: FPS,
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'a', start: 0, duration: 2, sourceDuration: 10 },
          { id: 'b', start: 3, duration: 2, locked: true },
          { id: 'c', start: 6, duration: 2 },
        ],
      },
    ],
  });
  const result = changeClipDuration(state, {
    clipId: 'a',
    input: '3.5s',
    overlapPolicy: OVERLAP_POLICIES.PUSH,
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'blocked');
  assert.equal(result.state, state);
  assert.equal(result.blocked.code, DURATION_BLOCK_REASONS.LOCKED_CLIP);
  assert.equal(result.blocked.clipId, 'b');
  assert.equal(clipMap(state).b.startFrames, 90);
});

test('end-fixed: moving start earlier blocks on previous clip overlap', () => {
  const state = createClipDurationState({
    fps: FPS,
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'p', start: 0, duration: 3, sourceDuration: 3 },
          { id: 'q', start: 3, duration: 2, sourceStart: 3, sourceDuration: 5 },
        ],
      },
    ],
  });
  const result = changeClipDuration(state, {
    clipId: 'q',
    input: '4s',
    anchorMode: ANCHOR_MODES.END,
    overlapPolicy: OVERLAP_POLICIES.PUSH,
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'blocked');
  assert.equal(result.state, state);
  assert.equal(result.blocked.code, DURATION_BLOCK_REASONS.OVERLAP);
  assert.deepEqual(result.blocked.overlaps[0].clipIds, ['p', 'q']);
  assert.equal(result.change.next.startFrames, 30);
  assert.equal(result.change.next.durationFrames, 120);
});

test('locked target clip/track and invalid command reasons', () => {
  const lockedClipState = createClipDurationState({
    fps: FPS,
    tracks: [{ id: 'v1', clips: [{ id: 'a', start: 0, duration: 2, locked: true }] }],
  });
  const lockedClip = changeClipDuration(lockedClipState, { clipId: 'a', input: '1s' });
  assert.equal(lockedClip.ok, false);
  assert.equal(lockedClip.blocked.code, DURATION_BLOCK_REASONS.LOCKED_CLIP);

  const lockedTrackState = createClipDurationState({
    fps: FPS,
    tracks: [{ id: 'v1', locked: true, clips: [{ id: 'a', start: 0, duration: 2 }] }],
  });
  const lockedTrack = changeClipDuration(lockedTrackState, { clipId: 'a', input: '1s' });
  assert.equal(lockedTrack.ok, false);
  assert.equal(lockedTrack.blocked.code, DURATION_BLOCK_REASONS.LOCKED_TRACK);

  const state = makeState();
  const missing = changeClipDuration(state, { clipId: 'nope', input: '1s' });
  assert.equal(missing.blocked.code, DURATION_BLOCK_REASONS.CLIP_NOT_FOUND);

  const badInput = changeClipDuration(state, { clipId: 'a', input: 'abc' });
  assert.equal(badInput.ok, false);
  assert.equal(badInput.blocked.code, DURATION_BLOCK_REASONS.INVALID_INPUT);
  assert.equal(badInput.blocked.reason, DURATION_INPUT_REASONS.NOT_A_NUMBER);

  const badAnchor = changeClipDuration(state, {
    clipId: 'a',
    input: '1s',
    anchorMode: 'center',
  });
  assert.equal(badAnchor.blocked.code, DURATION_BLOCK_REASONS.INVALID_ANCHOR_MODE);

  const badPolicy = changeClipDuration(state, {
    clipId: 'a',
    input: '1s',
    overlapPolicy: 'overwrite',
  });
  assert.equal(badPolicy.blocked.code, DURATION_BLOCK_REASONS.INVALID_OVERLAP_POLICY);

  const badCommand = changeClipDuration(state, null);
  assert.equal(badCommand.blocked.code, DURATION_BLOCK_REASONS.INVALID_COMMAND);
});

// ---------------------------------------------------------------------------
// Batch / multi-select
// ---------------------------------------------------------------------------

test('applyDurationBatch: per-item success and failure reporting', () => {
  const state = makeState();
  const result = applyDurationBatch(state, [
    { clipId: 'a', input: '3.5s' }, // keep-gap overlap -> blocked
    { clipId: 'b', input: '1s' }, // applied
    { clipId: 'missing', input: '1s' }, // blocked
    { clipId: 'c', input: 'bogus' }, // invalid input -> blocked
  ]);
  assert.equal(result.ok, false);
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.summary, {
    total: 4,
    applied: 1,
    noop: 0,
    blocked: 3,
    failed: 3,
  });
  assert.equal(result.results.length, 4);
  assert.equal(result.results[0].blocked.code, DURATION_BLOCK_REASONS.OVERLAP);
  assert.equal(result.results[1].ok, true);
  assert.equal(result.results[1].status, 'applied');
  assert.equal(result.results[2].blocked.code, DURATION_BLOCK_REASONS.CLIP_NOT_FOUND);
  assert.equal(result.results[3].blocked.code, DURATION_BLOCK_REASONS.INVALID_INPUT);
  assert.equal(result.results[3].blocked.reason, DURATION_INPUT_REASONS.NOT_A_NUMBER);
  // successful item was committed, failed items did not block it
  const clips = clipMap(result.state);
  assert.equal(clips.a.durationFrames, 60);
  assert.equal(clips.b.durationFrames, 30);
  assert.equal(clips.c.durationFrames, 60);

  const invalidBatch = applyDurationBatch(state, 'nope');
  assert.equal(invalidBatch.ok, false);
  assert.equal(invalidBatch.blocked.code, DURATION_BLOCK_REASONS.INVALID_BATCH);
});

test('applyDurationToSelection: same input to selected clips, failures separated', () => {
  const state = makeState();
  const result = applyDurationToSelection(state, {
    clipIds: ['a', 'b', 'missing'],
    input: '1.5s',
    overlapPolicy: OVERLAP_POLICIES.PUSH,
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'partial');
  assert.equal(result.summary.total, 3);
  assert.equal(result.summary.applied, 2);
  assert.equal(result.summary.blocked, 1);
  assert.equal(result.results[0].ok, true);
  assert.equal(result.results[1].ok, true);
  assert.equal(result.results[2].blocked.code, DURATION_BLOCK_REASONS.CLIP_NOT_FOUND);
  assert.equal(clipMap(result.state).a.durationFrames, 45);
  assert.equal(clipMap(result.state).b.durationFrames, 45);
  assert.deepEqual(result.selection.clipIds, ['a', 'b', 'missing']);

  const invalid = applyDurationToSelection(state, { input: '1s' });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.blocked.code, DURATION_BLOCK_REASONS.INVALID_SELECTION);

  const empty = applyDurationToSelection(state, { clipIds: [], input: '1s' });
  assert.equal(empty.ok, true);
  assert.equal(empty.status, 'noop');
  assert.equal(empty.summary.total, 0);
});

// ---------------------------------------------------------------------------
// Undo / AI commands / recipes / serialization
// ---------------------------------------------------------------------------

test('anchor/overlap mode setters and undo stack', () => {
  let state = makeState();
  const anchor = setDurationAnchorMode(state, ANCHOR_MODES.END);
  assert.equal(anchor.ok, true);
  assert.equal(anchor.status, 'applied');
  assert.equal(anchor.state.anchorMode, ANCHOR_MODES.END);
  state = anchor.state;

  const policy = setDurationOverlapPolicy(state, OVERLAP_POLICIES.PUSH);
  assert.equal(policy.ok, true);
  assert.equal(policy.state.overlapPolicy, OVERLAP_POLICIES.PUSH);
  state = policy.state;

  const applied = changeClipDuration(state, { clipId: 'a', input: '1s' });
  assert.equal(applied.ok, true);
  assert.equal(applied.state.history.length, 3);
  assert.equal(canUndoClipDuration(applied.state), true);
  assert.equal(getClipDurationHistory(applied.state).length, 3);
  assert.equal(applied.state.anchorMode, ANCHOR_MODES.END);
  assert.equal(clipMap(applied.state).a.durationFrames, 30);

  const undone = undoClipDuration(applied.state);
  assert.equal(undone.ok, true);
  assert.equal(undone.status, 'undone');
  assert.equal(undone.restored.type, 'setDuration');
  assert.equal(undone.restored.clipId, 'a');
  assert.equal(clipMap(undone.state).a.durationFrames, 60);
  assert.equal(undone.state.anchorMode, ANCHOR_MODES.END);

  const undoPolicy = undoClipDuration(undone.state);
  assert.equal(undoPolicy.ok, true);
  assert.equal(undoPolicy.state.overlapPolicy, OVERLAP_POLICIES.KEEP_GAP);
  const undoAnchor = undoClipDuration(undoPolicy.state);
  assert.equal(undoAnchor.state.anchorMode, ANCHOR_MODES.START);
  const nothing = undoClipDuration(undoAnchor.state);
  assert.equal(nothing.ok, false);
  assert.equal(nothing.blocked.code, DURATION_BLOCK_REASONS.NOTHING_TO_UNDO);
});

test('executeDurationInputCommand: dispatches UI-equivalent pure transitions', () => {
  let state = makeState();
  const setDuration = executeDurationInputCommand(state, {
    type: 'setDuration',
    clipId: 'a',
    input: '1s',
  });
  assert.equal(setDuration.ok, true);
  state = setDuration.state;
  assert.equal(clipMap(state).a.durationFrames, 30);

  const implicitType = executeDurationInputCommand(state, {
    clipId: 'a',
    input: '2s',
  });
  assert.equal(implicitType.ok, true);
  assert.equal(implicitType.status, 'applied');
  state = implicitType.state;
  assert.equal(clipMap(state).a.durationFrames, 60);

  const setMode = executeDurationInputCommand(state, {
    type: 'setAnchorMode',
    anchorMode: ANCHOR_MODES.END,
  });
  assert.equal(setMode.ok, true);
  assert.equal(setMode.state.anchorMode, ANCHOR_MODES.END);
  state = setMode.state;

  const setPolicy = executeDurationInputCommand(state, {
    type: 'setOverlapPolicy',
    overlapPolicy: OVERLAP_POLICIES.PUSH,
  });
  assert.equal(setPolicy.ok, true);
  state = setPolicy.state;

  const batch = executeDurationInputCommand(state, {
    type: 'batch',
    items: [{ clipId: 'b', input: '1s' }],
  });
  assert.equal(batch.ok, true);
  assert.equal(batch.summary.applied, 1);
  state = batch.state;

  const selection = executeDurationInputCommand(state, {
    type: 'applySelection',
    clipIds: ['c'],
    input: '1.5s',
  });
  assert.equal(selection.ok, true);
  assert.equal(selection.summary.applied, 1);
  state = selection.state;

  const undone = executeDurationInputCommand(state, { type: 'undo' });
  assert.equal(undone.ok, true);
  assert.equal(undone.status, 'undone');
  state = undone.state;

  const unknown = executeDurationInputCommand(state, { type: 'explode' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.blocked.code, DURATION_BLOCK_REASONS.UNKNOWN_COMMAND);

  const invalid = executeDurationInputCommand(state, 'nope');
  assert.equal(invalid.ok, false);
  assert.equal(invalid.blocked.code, DURATION_BLOCK_REASONS.INVALID_COMMAND);

  const alias = applyDurationTransition(state, { clipId: 'a', input: '2s' });
  assert.equal(alias.ok, true);
});

test('runDurationInputRecipe: ordered commands and partial failure reporting', () => {
  const state = makeState();
  const recipe = runDurationInputRecipe(state, [
    { type: 'setAnchorMode', anchorMode: ANCHOR_MODES.END },
    { type: 'setDuration', clipId: 'a', input: '1s' },
    { type: 'setOverlapPolicy', overlapPolicy: OVERLAP_POLICIES.PUSH },
    { type: 'setDuration', clipId: 'a', input: '2s' },
    { type: 'undo' },
  ]);
  assert.equal(recipe.ok, true);
  assert.equal(recipe.results.length, 5);
  assert.equal(recipe.summary.total, 5);
  assert.equal(recipe.summary.applied, 4);
  assert.equal(recipe.summary.blocked, 0);
  assert.equal(recipe.state.anchorMode, ANCHOR_MODES.END);
  assert.equal(recipe.state.overlapPolicy, OVERLAP_POLICIES.PUSH);
  assert.equal(clipMap(recipe.state).a.durationFrames, 30); // undo restored 1s end-fixed

  const partial = runDurationInputRecipe(state, [
    { type: 'setDuration', clipId: 'a', input: '1s' },
    { type: 'setDuration', clipId: 'missing', input: '1s' },
  ]);
  assert.equal(partial.ok, false);
  assert.equal(partial.summary.applied, 1);
  assert.equal(partial.summary.blocked, 1);
  assert.equal(partial.results[1].blocked.code, DURATION_BLOCK_REASONS.CLIP_NOT_FOUND);
  assert.equal(clipMap(partial.state).a.durationFrames, 30);

  const invalid = runDurationInputRecipe(state, 'nope');
  assert.equal(invalid.ok, false);
  assert.equal(invalid.blocked.code, DURATION_BLOCK_REASONS.INVALID_RECIPE);
});

test('serializeClipDurationState / deserializeClipDurationState round-trip', () => {
  const state = makeState();
  const changed = changeClipDuration(state, {
    clipId: 'a',
    input: '3.5s',
    overlapPolicy: OVERLAP_POLICIES.PUSH,
  });
  const json = serializeClipDurationState(changed.state);
  assert.equal(typeof json, 'string');
  const restored = deserializeClipDurationState(json);
  assert.deepEqual(restored, changed.state);
  assert.equal(restored.history.length, 1);
  assert.equal(deserializeClipDurationState(changed.state).version, CLIP_DURATION_INPUT_VERSION);

  const undone = undoClipDuration(restored);
  assert.equal(undone.ok, true);
  assert.deepEqual(clipMap(undone.state), clipMap(state));

  assert.equal(deserializeClipDurationState('not json'), null);
  assert.equal(deserializeClipDurationState(null), null);
  assert.equal(
    deserializeClipDurationState(JSON.stringify({ ...changed.state, version: 99 })),
    null,
  );
  assert.equal(
    deserializeClipDurationState(
      JSON.stringify({
        ...changed.state,
        tracks: [{ id: 'v1', clips: [{ id: 'a', start: -1, duration: 1 }] }],
      }),
    ),
    null,
  );
});

test('plans and transitions never mutate input state', () => {
  const state = makeState();
  const before = JSON.stringify(state);
  const plan = planClipDurationChange(state, {
    clipId: 'a',
    input: '3.5s',
    overlapPolicy: OVERLAP_POLICIES.PUSH,
  });
  assert.equal(plan.ok, true);
  assert.equal(JSON.stringify(state), before);
  assert.notEqual(plan.nextState, state);

  const blockedPlan = planClipDurationChange(state, { clipId: 'a', input: '3.5s' });
  assert.equal(blockedPlan.ok, false);
  assert.equal(blockedPlan.nextState, state);
  assert.equal(JSON.stringify(state), before);

  changeClipDuration(state, { clipId: 'a', input: '2.5s' });
  applyDurationBatch(state, [{ clipId: 'a', input: '1s' }]);
  applyDurationToSelection(state, { clipIds: ['a', 'b'], input: '1s' });
  assert.equal(JSON.stringify(state), before);
});
