import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SPEED_RIPPLE_VERSION,
  DEFAULT_FPS,
  MIN_CLIP_SPEED,
  MAX_CLIP_SPEED,
  SPEED_MODES,
  SPEED_BLOCK_REASONS,
  createSpeedRippleState,
  normalizeSpeedRippleState,
  computeNewDuration,
  getClipSourceDuration,
  getTrack,
  getClip,
  planClipSpeedChange,
  canChangeClipSpeed,
  changeClipSpeed,
  applySpeedTransition,
  setSpeedMode,
  canUndoClipSpeedChange,
  getUndoHistory,
  undoClipSpeedChange,
  executeSpeedCommand,
  runSpeedRecipe,
  serializeSpeedRippleState,
  deserializeSpeedRippleState,
} from '../src/modules/clip-speed-ripple-push.mjs';

function makeTimeline(extra = {}) {
  return createSpeedRippleState({
    fps: 30,
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'a', start: 0, duration: 4 },
          { id: 'b', start: 5, duration: 2 },
          { id: 'c', start: 8, duration: 2 },
        ],
      },
    ],
    ...extra,
  });
}

function clipsOf(state, trackId = 'v1') {
  return getTrack(state, trackId).clips.map((clip) => ({ ...clip }));
}

test('createSpeedRippleState: defaults, normalization, and validation', () => {
  const state = createSpeedRippleState({
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'b', start: 5, duration: 2 },
          { id: 'a', start: 0, duration: 4, speed: 2, sourceDuration: 8 },
        ],
      },
    ],
  });
  assert.equal(state.version, SPEED_RIPPLE_VERSION);
  assert.equal(state.fps, DEFAULT_FPS);
  assert.equal(state.mode, SPEED_MODES.RIPPLE);
  assert.deepEqual(state.history, []);
  assert.equal(state.tracks[0].locked, false);
  // sorted by start
  assert.deepEqual(state.tracks[0].clips.map((c) => c.id), ['a', 'b']);
  const a = getClip(state, 'a').clip;
  assert.equal(a.start, 0);
  assert.equal(a.duration, 4);
  assert.equal(a.speed, 2);
  assert.equal(a.sourceDuration, 8);
  assert.equal(a.groupId, null);
  assert.equal(a.locked, false);
  const b = getClip(state, 'b').clip;
  assert.equal(b.sourceDuration, 2);
  assert.equal(b.speed, 1);

  assert.throws(() => createSpeedRippleState(null), TypeError);
  assert.throws(() => createSpeedRippleState({ fps: 0 }), RangeError);
  assert.throws(() => createSpeedRippleState({ mode: 'push' }), RangeError);
  assert.throws(() => createSpeedRippleState({ tracks: 'x' }), TypeError);
  assert.throws(
    () =>
      createSpeedRippleState({
        tracks: [{ id: 'v1', clips: [{ id: 'a', start: -1, duration: 1 }] }],
      }),
    RangeError,
  );
  assert.throws(
    () =>
      createSpeedRippleState({
        tracks: [{ id: 'v1', clips: [{ id: 'a', start: 0, duration: 1, speed: 0 }] }],
      }),
    RangeError,
  );
  assert.throws(
    () =>
      createSpeedRippleState({
        tracks: [
          { id: 'v1', clips: [{ id: 'a', start: 0, duration: 1 }] },
          { id: 'v2', clips: [{ id: 'a', start: 0, duration: 1 }] },
        ],
      }),
    RangeError,
  );
  assert.deepEqual(normalizeSpeedRippleState(state), state);
});

test('computeNewDuration: speed multiplier, frame snap, minimum one frame', () => {
  assert.equal(computeNewDuration(4, 2, 30), 2);
  assert.equal(computeNewDuration(4, 0.5, 30), 8);
  assert.equal(computeNewDuration(3, 1.5, 30), 2);
  assert.equal(computeNewDuration(1, 3, 30), 10 / 30);
  assert.equal(computeNewDuration(0.01, 8, 30), 1 / 30);
  assert.throws(() => computeNewDuration(4, 0, 30), RangeError);
  assert.throws(() => computeNewDuration(4, MAX_CLIP_SPEED + 1, 30), RangeError);
  assert.throws(() => computeNewDuration(0, 1, 30), RangeError);
  assert.throws(() => computeNewDuration(4, 1, 0), RangeError);

  const clip = { duration: 2, speed: 2, sourceDuration: 4 };
  assert.equal(getClipSourceDuration(clip), 4);
  assert.equal(getClipSourceDuration({ duration: 2, speed: 2 }), 4);
  assert.throws(() => getClipSourceDuration(null), TypeError);
});

test('ripple mode: shortening pushes later clips left and preserves gaps', () => {
  const state = makeTimeline();
  const beforeJson = JSON.stringify(state);
  const result = changeClipSpeed(state, { clipId: 'a', speed: 2 });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'applied');
  assert.equal(result.blocked, null);
  assert.equal(result.change.previousSpeed, 1);
  assert.equal(result.change.speed, 2);
  assert.equal(result.change.previousDuration, 4);
  assert.equal(result.change.newDuration, 2);
  assert.equal(result.change.delta, -2);
  assert.equal(result.change.mode, SPEED_MODES.RIPPLE);
  assert.deepEqual(
    result.change.pushed.map((p) => [p.clipId, p.fromStart, p.toStart, p.delta]),
    [
      ['b', 5, 3, -2],
      ['c', 8, 6, -2],
    ],
  );
  const clips = clipsOf(result.state);
  assert.deepEqual(
    clips.map((c) => [c.id, c.start, c.duration, c.speed]),
    [
      ['a', 0, 2, 2],
      ['b', 3, 2, 1],
      ['c', 6, 2, 1],
    ],
  );
  // gaps preserved: a.end=2 b=3 gap 1, b.end=5 c=6 gap 1
  assert.equal(clips[1].start - (clips[0].start + clips[0].duration), 1);
  assert.equal(clips[2].start - (clips[1].start + clips[1].duration), 1);
  // input state untouched
  assert.equal(JSON.stringify(state), beforeJson);
  assert.equal(result.state.history.length, 1);
});

test('ripple mode: slowing down pushes later clips right', () => {
  const state = makeTimeline();
  const result = changeClipSpeed(state, { clipId: 'a', speed: 0.5 });
  assert.equal(result.ok, true);
  assert.equal(result.change.newDuration, 8);
  assert.equal(result.change.delta, 4);
  assert.deepEqual(
    result.change.pushed.map((p) => [p.clipId, p.toStart]),
    [
      ['b', 9],
      ['c', 12],
    ],
  );
  const clips = clipsOf(result.state);
  assert.equal(clips[1].start - (clips[0].start + clips[0].duration), 1);
  assert.equal(clips[2].start - (clips[1].start + clips[1].duration), 1);
});

test('sourceDuration drives new duration for already sped-up clips', () => {
  const state = createSpeedRippleState({
    tracks: [{ id: 'v1', clips: [{ id: 'a', start: 0, duration: 2, speed: 2, sourceDuration: 4 }] }],
  });
  const result = changeClipSpeed(state, { clipId: 'a', speed: 1 });
  assert.equal(result.ok, true);
  assert.equal(result.change.newDuration, 4);
  assert.equal(getClip(result.state, 'a').clip.speed, 1);
});

test('keep-gap mode: shortening leaves gaps and later clips untouched', () => {
  const state = makeTimeline({ mode: SPEED_MODES.KEEP_GAP });
  const result = changeClipSpeed(state, { clipId: 'a', speed: 2 });
  assert.equal(result.ok, true);
  assert.equal(result.change.mode, SPEED_MODES.KEEP_GAP);
  assert.deepEqual(result.change.pushed, []);
  const clips = clipsOf(result.state);
  assert.deepEqual(
    clips.map((c) => [c.id, c.start, c.duration]),
    [
      ['a', 0, 2],
      ['b', 5, 2],
      ['c', 8, 2],
    ],
  );
});

test('keep-gap mode: overlap blocks change, marks blocked, restores original state', () => {
  const state = makeTimeline({ mode: SPEED_MODES.KEEP_GAP });
  const beforeJson = JSON.stringify(state);
  const result = changeClipSpeed(state, { clipId: 'a', speed: 0.5 });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'blocked');
  assert.equal(result.state, state);
  assert.equal(JSON.stringify(state), beforeJson);
  assert.equal(result.blocked.code, SPEED_BLOCK_REASONS.OVERLAP);
  assert.deepEqual(result.blocked.overlaps, [
    { trackId: 'v1', clipIds: ['a', 'b'], overlapStart: 5, overlapEnd: 7 },
  ]);
  assert.equal(result.change.newDuration, 8);
  assert.equal(result.change.delta, 4);
  assert.equal(result.change.pushed.length, 0);
  assert.equal(result.state.history.length, 0);

  const dry = canChangeClipSpeed(state, { clipId: 'a', speed: 0.5 });
  assert.equal(dry.ok, false);
  assert.equal(dry.status, 'blocked');
  assert.equal(dry.blocked.code, SPEED_BLOCK_REASONS.OVERLAP);
});

test('keep-gap mode: lengthening succeeds when there is enough gap', () => {
  const state = createSpeedRippleState({
    mode: SPEED_MODES.KEEP_GAP,
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'a', start: 0, duration: 4 },
          { id: 'b', start: 10, duration: 2 },
        ],
      },
    ],
  });
  const result = changeClipSpeed(state, { clipId: 'a', speed: 0.5 });
  assert.equal(result.ok, true);
  const clips = clipsOf(result.state);
  assert.equal(clips[0].duration, 8);
  assert.equal(clips[1].start, 10);
  assert.equal(result.change.pushed.length, 0);
});

test('per-command mode override does not change stored mode', () => {
  const state = makeTimeline();
  const blockedResult = changeClipSpeed(state, {
    clipId: 'a',
    speed: 0.5,
    mode: SPEED_MODES.KEEP_GAP,
  });
  assert.equal(blockedResult.ok, false);
  assert.equal(blockedResult.blocked.code, SPEED_BLOCK_REASONS.OVERLAP);
  assert.equal(state.mode, SPEED_MODES.RIPPLE);

  const okResult = changeClipSpeed(state, { clipId: 'a', speed: 2, mode: SPEED_MODES.KEEP_GAP });
  assert.equal(okResult.ok, true);
  assert.equal(okResult.state.mode, SPEED_MODES.RIPPLE);
  assert.deepEqual(okResult.change.pushed, []);
});

test('setSpeedMode: switches mode, records history, and is undoable', () => {
  const state = makeTimeline();
  const noop = setSpeedMode(state, SPEED_MODES.RIPPLE);
  assert.equal(noop.ok, true);
  assert.equal(noop.status, 'noop');
  assert.equal(noop.state, state);

  const changed = setSpeedMode(state, SPEED_MODES.KEEP_GAP);
  assert.equal(changed.ok, true);
  assert.equal(changed.status, 'applied');
  assert.equal(changed.state.mode, SPEED_MODES.KEEP_GAP);
  assert.equal(changed.change.previousMode, SPEED_MODES.RIPPLE);
  assert.equal(changed.state.history.length, 1);
  assert.equal(canUndoClipSpeedChange(changed.state), true);

  const undone = undoClipSpeedChange(changed.state);
  assert.equal(undone.ok, true);
  assert.equal(undone.state.mode, SPEED_MODES.RIPPLE);
  assert.equal(undone.state.history.length, 0);

  const invalid = setSpeedMode(state, 'push');
  assert.equal(invalid.ok, false);
  assert.equal(invalid.blocked.code, SPEED_BLOCK_REASONS.INVALID_MODE);
  assert.equal(invalid.state, state);
});

test('same speed is a no-op with unchanged state reference and no history', () => {
  const state = makeTimeline();
  const result = changeClipSpeed(state, { clipId: 'a', speed: 1 });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'noop');
  assert.equal(result.state, state);
  assert.equal(result.change.delta, 0);
  assert.equal(state.history.length, 0);
});

test('invalid commands and unknown clips are blocked with original state', () => {
  const state = makeTimeline();
  const missing = changeClipSpeed(state, { clipId: 'zz', speed: 2 });
  assert.equal(missing.ok, false);
  assert.equal(missing.blocked.code, SPEED_BLOCK_REASONS.CLIP_NOT_FOUND);
  assert.equal(missing.state, state);

  const badSpeed = changeClipSpeed(state, { clipId: 'a', speed: NaN });
  assert.equal(badSpeed.blocked.code, SPEED_BLOCK_REASONS.INVALID_SPEED);
  assert.equal(badSpeed.state, state);

  const outOfRange = changeClipSpeed(state, { clipId: 'a', speed: MAX_CLIP_SPEED + 1 });
  assert.equal(outOfRange.blocked.code, SPEED_BLOCK_REASONS.INVALID_SPEED);

  const belowMin = changeClipSpeed(state, { clipId: 'a', speed: MIN_CLIP_SPEED / 2 });
  assert.equal(belowMin.blocked.code, SPEED_BLOCK_REASONS.INVALID_SPEED);

  const badMode = changeClipSpeed(state, { clipId: 'a', speed: 2, mode: 'push' });
  assert.equal(badMode.blocked.code, SPEED_BLOCK_REASONS.INVALID_MODE);

  const notObject = changeClipSpeed(state, null);
  assert.equal(notObject.blocked.code, SPEED_BLOCK_REASONS.INVALID_COMMAND);
  assert.equal(notObject.state, state);
});

test('locked clip and locked track block target speed changes', () => {
  const lockedClipState = createSpeedRippleState({
    tracks: [{ id: 'v1', clips: [{ id: 'a', start: 0, duration: 4, locked: true }] }],
  });
  const r1 = changeClipSpeed(lockedClipState, { clipId: 'a', speed: 2 });
  assert.equal(r1.ok, false);
  assert.equal(r1.blocked.code, SPEED_BLOCK_REASONS.LOCKED_CLIP);
  assert.equal(r1.state, lockedClipState);

  const lockedTrackState = createSpeedRippleState({
    tracks: [{ id: 'v1', locked: true, clips: [{ id: 'a', start: 0, duration: 4 }] }],
  });
  const r2 = changeClipSpeed(lockedTrackState, { clipId: 'a', speed: 2 });
  assert.equal(r2.ok, false);
  assert.equal(r2.blocked.code, SPEED_BLOCK_REASONS.LOCKED_TRACK);
  assert.equal(r2.state, lockedTrackState);
});

test('ripple mode: locked subsequent clip stays put; overlap blocks, shortening succeeds', () => {
  const state = createSpeedRippleState({
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'a', start: 0, duration: 4 },
          { id: 'b', start: 5, duration: 2, locked: true },
          { id: 'c', start: 10, duration: 2 },
        ],
      },
    ],
  });

  const blockedResult = changeClipSpeed(state, { clipId: 'a', speed: 0.5 });
  assert.equal(blockedResult.ok, false);
  assert.equal(blockedResult.blocked.code, SPEED_BLOCK_REASONS.OVERLAP);
  assert.equal(blockedResult.state, state);
  assert.deepEqual(blockedResult.change.skipped, [
    { clipId: 'b', trackId: 'v1', reason: 'locked-clip' },
  ]);
  assert.deepEqual(
    blockedResult.change.pushed.map((p) => [p.clipId, p.toStart]),
    [['c', 14]],
  );

  const okResult = changeClipSpeed(state, { clipId: 'a', speed: 2 });
  assert.equal(okResult.ok, true);
  const clips = clipsOf(okResult.state);
  assert.equal(clips[0].duration, 2);
  assert.equal(clips[1].start, 5);
  assert.equal(clips[2].start, 8);
  assert.deepEqual(okResult.change.skipped, [
    { clipId: 'b', trackId: 'v1', reason: 'locked-clip' },
  ]);
  assert.deepEqual(
    okResult.change.pushed.map((p) => [p.clipId, p.toStart]),
    [['c', 8]],
  );
});

test('ripple mode: grouped clips move together across tracks', () => {
  const state = createSpeedRippleState({
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'a', start: 0, duration: 4 },
          { id: 'b', start: 5, duration: 2, groupId: 'g1' },
        ],
      },
      {
        id: 'a1',
        clips: [
          { id: 'd', start: 5, duration: 2, groupId: 'g1' },
          { id: 'e', start: 11, duration: 2 },
        ],
      },
    ],
  });
  const result = changeClipSpeed(state, { clipId: 'a', speed: 0.5 });
  assert.equal(result.ok, true);
  assert.equal(getClip(result.state, 'b').clip.start, 9);
  assert.equal(getClip(result.state, 'd').clip.start, 9);
  assert.equal(getClip(result.state, 'e').clip.start, 11);
  const pushedMap = new Map(result.change.pushed.map((p) => [p.clipId, p]));
  assert.equal(pushedMap.get('b').grouped, true);
  assert.equal(pushedMap.get('d').grouped, true);
  assert.equal(pushedMap.get('d').trackId, 'a1');
  assert.equal(pushedMap.get('d').delta, 4);
});

test('ripple mode: group with locked member is immovable and can block overlap', () => {
  const state = createSpeedRippleState({
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'a', start: 0, duration: 4 },
          { id: 'b', start: 5, duration: 2, groupId: 'g1' },
        ],
      },
      {
        id: 'v2',
        locked: true,
        clips: [{ id: 'd', start: 5, duration: 2, groupId: 'g1' }],
      },
    ],
  });

  const blockedResult = changeClipSpeed(state, { clipId: 'a', speed: 0.5 });
  assert.equal(blockedResult.ok, false);
  assert.equal(blockedResult.blocked.code, SPEED_BLOCK_REASONS.OVERLAP);
  assert.equal(blockedResult.state, state);
  assert.deepEqual(
    blockedResult.change.skipped.map((s) => [s.clipId, s.reason]),
    [
      ['b', 'group-locked'],
      ['d', 'group-locked'],
    ],
  );

  const okResult = changeClipSpeed(state, { clipId: 'a', speed: 2 });
  assert.equal(okResult.ok, true);
  assert.equal(getClip(okResult.state, 'b').clip.start, 5);
  assert.equal(getClip(okResult.state, 'd').clip.start, 5);
  assert.deepEqual(okResult.change.pushed, []);
  assert.equal(okResult.change.skipped.length, 2);
});

test('ripple mode: group push that would move a clip before 0 is blocked', () => {
  const state = createSpeedRippleState({
    tracks: [
      {
        id: 'v1',
        clips: [
          { id: 'a', start: 0, duration: 4 },
          { id: 'b', start: 5, duration: 2, groupId: 'g1' },
        ],
      },
      {
        id: 'v2',
        clips: [{ id: 'd', start: 0, duration: 2, groupId: 'g1' }],
      },
    ],
  });
  const result = changeClipSpeed(state, { clipId: 'a', speed: 2 });
  assert.equal(result.ok, false);
  assert.equal(result.blocked.code, SPEED_BLOCK_REASONS.NEGATIVE_START);
  assert.equal(result.blocked.clipId, 'd');
  assert.equal(result.state, state);
});

test('undo restores previous state snapshots in LIFO order', () => {
  const state = makeTimeline();
  const r1 = changeClipSpeed(state, { clipId: 'a', speed: 2 });
  assert.equal(r1.ok, true);
  assert.equal(r1.state.history.length, 1);
  const entry = getUndoHistory(r1.state)[0];
  assert.equal(entry.type, 'setSpeed');
  assert.equal(entry.clipId, 'a');
  assert.equal(entry.before.mode, SPEED_MODES.RIPPLE);
  assert.equal(entry.before.tracks[0].clips[0].duration, 4);
  assert.equal(entry.after.tracks[0].clips[0].duration, 2);
  assert.equal(entry.after.tracks[0].clips[1].start, 3);

  // B now starts at 3, duration 2; speed 2 -> duration 1.
  const r2 = changeClipSpeed(r1.state, { clipId: 'b', speed: 2 });
  assert.equal(r2.ok, true);
  assert.equal(r2.state.history.length, 2);
  assert.equal(getClip(r2.state, 'b').clip.duration, 1);

  const undo2 = undoClipSpeedChange(r2.state);
  assert.equal(undo2.ok, true);
  assert.equal(undo2.status, 'undone');
  assert.equal(undo2.restored.clipId, 'b');
  assert.equal(getClip(undo2.state, 'b').clip.duration, 2);
  assert.equal(getClip(undo2.state, 'b').clip.speed, 1);
  assert.equal(getClip(undo2.state, 'a').clip.duration, 2);
  assert.equal(undo2.state.history.length, 1);

  const undo1 = undoClipSpeedChange(undo2.state);
  assert.equal(undo1.ok, true);
  assert.equal(undo1.restored.clipId, 'a');
  const clips = clipsOf(undo1.state);
  assert.deepEqual(
    clips.map((c) => [c.id, c.start, c.duration, c.speed]),
    [
      ['a', 0, 4, 1],
      ['b', 5, 2, 1],
      ['c', 8, 2, 1],
    ],
  );
  assert.equal(undo1.state.history.length, 0);
  assert.equal(canUndoClipSpeedChange(undo1.state), false);

  const empty = undoClipSpeedChange(undo1.state);
  assert.equal(empty.ok, false);
  assert.equal(empty.blocked.code, SPEED_BLOCK_REASONS.NOTHING_TO_UNDO);
  assert.equal(empty.state, undo1.state);
});

test('serialize / deserialize round-trip including undo history', () => {
  const state = makeTimeline();
  const changed = changeClipSpeed(state, { clipId: 'a', speed: 2 }).state;
  const json = serializeSpeedRippleState(changed);
  const restored = deserializeSpeedRippleState(json);
  assert.deepEqual(restored, changed);
  assert.equal(restored.history.length, 1);
  const undone = undoClipSpeedChange(restored);
  assert.deepEqual(undone.state.tracks, state.tracks);

  const fromObject = deserializeSpeedRippleState(JSON.parse(json));
  assert.deepEqual(fromObject, changed);

  assert.equal(deserializeSpeedRippleState('{not json'), null);
  assert.equal(deserializeSpeedRippleState(JSON.stringify({ ...changed, version: 99 })), null);
  assert.equal(deserializeSpeedRippleState({ version: SPEED_RIPPLE_VERSION, tracks: 'x' }), null);
  assert.equal(deserializeSpeedRippleState(null), null);
});

test('executeSpeedCommand and runSpeedRecipe drive the same pure transitions', () => {
  const state = makeTimeline();

  const viaCommand = executeSpeedCommand(state, { type: 'setSpeed', clipId: 'a', speed: 2 });
  assert.equal(viaCommand.ok, true);
  assert.equal(getClip(viaCommand.state, 'a').clip.duration, 2);
  assert.deepEqual(viaCommand.state, applySpeedTransition(state, { clipId: 'a', speed: 2 }).state);

  const toggled = executeSpeedCommand(state, { type: 'toggleMode' });
  assert.equal(toggled.ok, true);
  assert.equal(toggled.state.mode, SPEED_MODES.KEEP_GAP);
  const toggledBack = executeSpeedCommand(toggled.state, { type: 'toggleMode' });
  assert.equal(toggledBack.state.mode, SPEED_MODES.RIPPLE);

  const setMode = executeSpeedCommand(state, { type: 'setMode', mode: SPEED_MODES.KEEP_GAP });
  assert.equal(setMode.ok, true);
  assert.equal(setMode.state.mode, SPEED_MODES.KEEP_GAP);

  const undo = executeSpeedCommand(viaCommand.state, { type: 'undo' });
  assert.equal(undo.ok, true);
  assert.deepEqual(undo.state.tracks, state.tracks);

  const unknown = executeSpeedCommand(state, { type: 'explode' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.blocked.code, SPEED_BLOCK_REASONS.UNKNOWN_COMMAND);
  assert.equal(unknown.state, state);

  const badCommand = executeSpeedCommand(state, 'setSpeed');
  assert.equal(badCommand.ok, false);
  assert.equal(badCommand.blocked.code, SPEED_BLOCK_REASONS.INVALID_COMMAND);

  const recipe = runSpeedRecipe(state, [
    { type: 'setSpeed', clipId: 'a', speed: 2 },
    { type: 'setSpeed', clipId: 'a', speed: 1 },
    { type: 'undo' },
  ]);
  assert.equal(recipe.ok, true);
  assert.equal(recipe.results.length, 3);
  assert.equal(recipe.results.every((r) => r.ok), true);
  // final state is after first step: a sped up to 2, b pushed to 3
  assert.equal(getClip(recipe.state, 'a').clip.duration, 2);
  assert.equal(getClip(recipe.state, 'a').clip.speed, 2);
  assert.equal(getClip(recipe.state, 'b').clip.start, 3);
  assert.equal(recipe.state.history.length, 1);

  const recipeWithBlocked = runSpeedRecipe(state, [
    { type: 'setMode', mode: SPEED_MODES.KEEP_GAP },
    { type: 'setSpeed', clipId: 'a', speed: 0.5 },
    { type: 'setSpeed', clipId: 'a', speed: 2 },
  ]);
  assert.equal(recipeWithBlocked.ok, false);
  assert.equal(recipeWithBlocked.results[1].ok, false);
  assert.equal(recipeWithBlocked.results[1].blocked.code, SPEED_BLOCK_REASONS.OVERLAP);
  assert.equal(recipeWithBlocked.results[2].ok, true);
  assert.equal(getClip(recipeWithBlocked.state, 'a').clip.duration, 2);

  const badRecipe = runSpeedRecipe(state, 'not-array');
  assert.equal(badRecipe.ok, false);
  assert.equal(badRecipe.blocked.code, SPEED_BLOCK_REASONS.INVALID_RECIPE);
  assert.equal(badRecipe.state, state);
});

test('planClipSpeedChange does not mutate input and reports preview data', () => {
  const state = makeTimeline();
  const before = JSON.stringify(state);
  const plan = planClipSpeedChange(state, { clipId: 'a', speed: 2 });
  assert.equal(plan.ok, true);
  assert.equal(plan.status, 'applied');
  assert.equal(plan.nextState.history.length, 0);
  assert.equal(getClip(plan.nextState, 'a').clip.duration, 2);
  assert.equal(getClip(plan.nextState, 'b').clip.start, 3);
  assert.equal(JSON.stringify(state), before);
});
