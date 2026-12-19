import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SCRUB_AUDIO_PREVIEW_VERSION,
  SCRUB_PHASES,
  SCRUB_DIRECTIONS,
  SCRUB_SKIP_REASONS,
  SCRUB_REASONS,
  DEFAULT_SCRUB_AUDIO_OPTIONS,
  SCRUB_AUDIO_ICONS,
  SCRUB_AUDIO_PLATFORM,
  SCRUB_AUDIO_OPERATIONS,
  createScrubSession,
  beginScrub,
  moveScrub,
  endScrub,
  cancelScrub,
  getScrubPlayback,
  computeScrubAudioPreview,
  executeScrubAudioCommand,
  runScrubAudioRecipe,
} from '../src/modules/timeline-scrub-audio-preview.mjs';

const TIMELINE = { start: 0, end: 10 };

function makeTracks() {
  return [
    { id: 'a1', kind: 'audio' },
    { id: 'a2', kind: 'audio_music', muted: true },
    { id: 'a3', kind: 'audio_voice', locked: true },
    { id: 'v1', kind: 'video' },
    { id: 's1', kind: 'subtitle' },
    { id: 'a4', kind: 'audio', locked: true, muted: true },
    { id: 'a5', kind: 'audio', audio: false },
  ];
}

function close(actual, expected, epsilon = 1e-9) {
  assert.equal(typeof actual, 'number', `expected number, got ${typeof actual}`);
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

function startedSession(overrides = {}) {
  const created = createScrubSession({
    scrubId: 'scrub-test',
    position: 2,
    playing: true,
    timeline: TIMELINE,
    ...overrides,
  });
  assert.equal(created.ok, true);
  const begun = beginScrub(created.session, { now: 100 });
  assert.equal(begun.ok, true);
  return begun.session;
}

// ---------------------------------------------------------------------------
// Constants & meta
// ---------------------------------------------------------------------------

test('constants are frozen and expose expected phases/directions/reasons/icons', () => {
  assert.equal(SCRUB_AUDIO_PREVIEW_VERSION, 1);
  assert.ok(Object.isFrozen(SCRUB_PHASES));
  assert.ok(Object.isFrozen(SCRUB_DIRECTIONS));
  assert.ok(Object.isFrozen(SCRUB_SKIP_REASONS));
  assert.ok(Object.isFrozen(SCRUB_REASONS));
  assert.ok(Object.isFrozen(DEFAULT_SCRUB_AUDIO_OPTIONS));
  assert.ok(Object.isFrozen(SCRUB_AUDIO_ICONS));
  assert.ok(Object.isFrozen(SCRUB_AUDIO_PLATFORM));
  assert.ok(Object.isFrozen(SCRUB_AUDIO_OPERATIONS));

  assert.deepEqual(Object.values(SCRUB_PHASES), ['idle', 'scrubbing', 'ended', 'cancelled']);
  assert.deepEqual(Object.values(SCRUB_DIRECTIONS), ['forward', 'backward', 'stationary']);
  assert.equal(SCRUB_AUDIO_ICONS.PLAYHEAD, 'playhead');
  assert.equal(SCRUB_AUDIO_ICONS.WAVEFORM, 'waveform');
  assert.equal(DEFAULT_SCRUB_AUDIO_OPTIONS.minDuration < DEFAULT_SCRUB_AUDIO_OPTIONS.maxDuration, true);
  assert.equal(SCRUB_AUDIO_PLATFORM.target, 'darwin');
  assert.equal(SCRUB_AUDIO_PLATFORM.timeUnit, 'seconds');
  assert.deepEqual(SCRUB_AUDIO_PLATFORM.macOnly, []);
  assert.deepEqual(SCRUB_AUDIO_PLATFORM.dependencies, []);
  assert.ok(SCRUB_AUDIO_OPERATIONS.includes('scrub.begin'));
  assert.ok(SCRUB_AUDIO_OPERATIONS.includes('scrub.move'));
  assert.ok(SCRUB_AUDIO_OPERATIONS.includes('scrub.end'));
  assert.ok(SCRUB_AUDIO_OPERATIONS.includes('scrub.cancel'));
  assert.ok(SCRUB_AUDIO_OPERATIONS.includes('scrub.preview'));
});

// ---------------------------------------------------------------------------
// Session creation
// ---------------------------------------------------------------------------

test('createScrubSession defaults to idle at position 0, paused', () => {
  const result = createScrubSession();
  assert.equal(result.ok, true);
  const { session } = result;
  assert.equal(session.version, 1);
  assert.equal(session.scrubId, 'scrub');
  assert.equal(session.phase, SCRUB_PHASES.IDLE);
  assert.equal(session.position, 0);
  assert.equal(session.startPosition, 0);
  assert.equal(session.playing, false);
  assert.equal(session.wasPlaying, null);
  assert.equal(session.pausedForScrub, false);
  assert.equal(session.direction, SCRUB_DIRECTIONS.STATIONARY);
  assert.equal(session.previewSeq, 0);
  assert.equal(session.moveCount, 0);
  assert.equal(session.lastPreview, null);
  assert.deepEqual(session.timeline, { start: 0, end: null });
});

test('createScrubSession captures timeline/options and clamps initial position', () => {
  const result = createScrubSession({
    scrubId: 's1',
    position: 99,
    playing: true,
    timeline: TIMELINE,
    options: { minDuration: 0.05, maxDuration: 0.2 },
    now: 12,
  });
  assert.equal(result.ok, true);
  const { session } = result;
  assert.equal(session.position, 10);
  assert.equal(session.startPosition, 10);
  assert.equal(session.playing, true);
  assert.equal(session.timeline.start, 0);
  assert.equal(session.timeline.end, 10);
  assert.equal(session.options.minDuration, 0.05);
  assert.equal(session.options.maxDuration, 0.2);
  assert.equal(session.lastMoveAt, 12);
});

test('createScrubSession defends against invalid input', () => {
  assert.equal(createScrubSession([]).reason, SCRUB_REASONS.INVALID_INPUT);
  assert.equal(createScrubSession('x').reason, SCRUB_REASONS.INVALID_INPUT);
  assert.equal(createScrubSession({ position: Number.NaN }).reason, SCRUB_REASONS.INVALID_POSITION);
  assert.equal(createScrubSession({ position: '5' }).reason, SCRUB_REASONS.INVALID_POSITION);
  assert.equal(createScrubSession({ playing: 'yes' }).reason, SCRUB_REASONS.INVALID_PLAYING);
  assert.equal(createScrubSession({ scrubId: '' }).reason, SCRUB_REASONS.INVALID_SCRUB_ID);
  assert.equal(createScrubSession({ now: 'later' }).reason, SCRUB_REASONS.INVALID_TIME);
  assert.equal(
    createScrubSession({ timeline: { start: 5, end: 1 } }).reason,
    SCRUB_REASONS.INVALID_TIMELINE,
  );
  assert.equal(
    createScrubSession({ timeline: { start: 0, end: Number.NaN } }).reason,
    SCRUB_REASONS.INVALID_TIMELINE,
  );
  assert.equal(createScrubSession({ timeline: 'bad' }).reason, SCRUB_REASONS.INVALID_TIMELINE);
});

test('createScrubSession normalizes invalid options instead of failing', () => {
  const result = createScrubSession({
    options: { minDuration: -1, maxDuration: 'x', baseDuration: 0, velocityGain: -5, behindRatio: 3 },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.session.options, { ...DEFAULT_SCRUB_AUDIO_OPTIONS });
});

test('createScrubSession keeps maxDuration >= minDuration and clamps baseDuration', () => {
  const result = createScrubSession({
    options: { minDuration: 0.1, maxDuration: 0.05, baseDuration: 0.02 },
  });
  assert.equal(result.ok, true);
  assert.equal(result.session.options.minDuration, 0.1);
  assert.equal(result.session.options.maxDuration, 0.1);
  assert.equal(result.session.options.baseDuration, 0.1);
});

// ---------------------------------------------------------------------------
// beginScrub
// ---------------------------------------------------------------------------

test('beginScrub stores playback state, pauses playback, and anchors start position', () => {
  const created = createScrubSession({ scrubId: 's1', position: 2, playing: true, timeline: TIMELINE, now: 50 });
  const result = beginScrub(created.session, { position: 3, now: 100 });
  assert.equal(result.ok, true);
  const { session, event } = result;
  assert.equal(session.phase, SCRUB_PHASES.SCRUBBING);
  assert.equal(session.position, 3);
  assert.equal(session.startPosition, 3);
  assert.equal(session.lastPosition, 3);
  assert.equal(session.playing, false);
  assert.equal(session.wasPlaying, true);
  assert.equal(session.pausedForScrub, true);
  assert.equal(session.startedAt, 100);
  assert.equal(session.lastMoveAt, 100);
  assert.equal(session.lastPreview, null);
  assert.equal(event.type, 'scrub-start');
  assert.equal(event.pausedPlayback, true);
  assert.equal(event.resumeOnEnd, true);
  assert.equal(event.playing, false);
  assert.equal(event.wasPlaying, true);
  assert.equal(event.position, 3);
});

test('beginScrub records paused state when playback was not running', () => {
  const created = createScrubSession({ position: 2, playing: false, timeline: TIMELINE });
  const result = beginScrub(created.session);
  assert.equal(result.ok, true);
  assert.equal(result.session.wasPlaying, false);
  assert.equal(result.session.pausedForScrub, false);
  assert.equal(result.session.playing, false);
  assert.equal(result.event.resumeOnEnd, false);
});

test('beginScrub clamps position to timeline bounds', () => {
  const created = createScrubSession({ position: 2, timeline: TIMELINE });
  const result = beginScrub(created.session, { position: 42 });
  assert.equal(result.ok, true);
  assert.equal(result.session.position, 10);
  assert.equal(result.session.startPosition, 10);
});

test('beginScrub rejects double start and invalid arguments without changing state', () => {
  const session = startedSession();
  const again = beginScrub(session, { position: 5 });
  assert.equal(again.ok, false);
  assert.equal(again.reason, SCRUB_REASONS.ALREADY_SCRUBBING);
  assert.equal(again.session, session);

  const idle = createScrubSession({ position: 2, timeline: TIMELINE }).session;
  const badPos = beginScrub(idle, { position: Number.NaN });
  assert.equal(badPos.reason, SCRUB_REASONS.INVALID_POSITION);
  assert.equal(badPos.session, idle);

  const badPlaying = beginScrub(idle, { playing: 'yes' });
  assert.equal(badPlaying.reason, SCRUB_REASONS.INVALID_PLAYING);
  assert.equal(badPlaying.session, idle);

  const badNow = beginScrub(idle, { now: 'x' });
  assert.equal(badNow.reason, SCRUB_REASONS.INVALID_TIME);
  assert.equal(badNow.session, idle);

  const badInput = beginScrub(idle, null);
  assert.equal(badInput.reason, SCRUB_REASONS.INVALID_INPUT);
  assert.equal(badInput.session, idle);

  const badSession = beginScrub(null);
  assert.equal(badSession.reason, SCRUB_REASONS.INVALID_SESSION);
});

// ---------------------------------------------------------------------------
// moveScrub & preview window
// ---------------------------------------------------------------------------

test('moveScrub emits first preview token with forward window and shouldPlay', () => {
  const session = startedSession({ position: 2 });
  const result = moveScrub(session, {
    position: 3,
    dt: 0.01,
    tracks: makeTracks(),
  });
  assert.equal(result.ok, true);
  const { preview, event, session: next } = result;
  assert.equal(preview.ok, true);
  assert.equal(preview.token, 1);
  assert.equal(preview.supersedesToken, null);
  assert.equal(preview.duplicate, false);
  assert.equal(preview.shouldPlay, true);
  assert.equal(preview.audible, true);
  assert.equal(preview.direction, SCRUB_DIRECTIONS.FORWARD);
  // delta 1 over dt 0.01s => velocity 100 => duration clamps to max 0.4
  close(preview.velocity, 100);
  close(preview.duration, 0.4);
  close(preview.segment.before, 0.4 * 0.25);
  close(preview.segment.after, 0.4 * 0.75);
  close(preview.segment.start, 3 - 0.1);
  close(preview.segment.end, 3 + 0.3);
  assert.deepEqual(preview.highlights.map((h) => h.trackId), ['a1', 'v1']);
  assert.equal(next.position, 3);
  assert.equal(next.lastPreview.token, 1);
  assert.equal(next.moveCount, 1);
  assert.equal(event.type, 'scrub-move');
  assert.equal(event.token, 1);
  assert.equal(event.stopPrevious, false);
  assert.equal(event.shouldPlay, true);
});

test('moveScrub without scrubbing returns NOT_SCRUBBING and keeps session', () => {
  const created = createScrubSession({ position: 1, timeline: TIMELINE });
  const result = moveScrub(created.session, { position: 2, tracks: [] });
  assert.equal(result.ok, false);
  assert.equal(result.reason, SCRUB_REASONS.NOT_SCRUBBING);
  assert.equal(result.session, created.session);

  const begun = beginScrub(created.session);
  const ended = endScrub(begun.session);
  const afterEnd = moveScrub(ended.session, { position: 2, tracks: [] });
  assert.equal(afterEnd.reason, SCRUB_REASONS.NOT_SCRUBBING);
});

test('moveScrub updates position and clamps to timeline bounds', () => {
  const session = startedSession({ position: 2 });
  const result = moveScrub(session, { position: 50, tracks: [{ id: 'a1', kind: 'audio' }] });
  assert.equal(result.ok, true);
  assert.equal(result.preview.position, 10);
  assert.equal(result.preview.requestedPosition, 50);
  assert.equal(result.preview.clamped, true);
  close(result.preview.segment.end, 10);
  close(result.preview.segment.start, 9.84);
  assert.equal(result.session.position, 10);
});

test('moveScrub rejects invalid move input without changing session', () => {
  const session = startedSession();
  const cases = [
    [{ position: Number.NaN }, SCRUB_REASONS.INVALID_POSITION],
    [{ position: '5' }, SCRUB_REASONS.INVALID_POSITION],
    [{}, SCRUB_REASONS.INVALID_POSITION],
    [{ position: 3, velocity: -1 }, SCRUB_REASONS.INVALID_VELOCITY],
    [{ position: 3, velocity: 'fast' }, SCRUB_REASONS.INVALID_VELOCITY],
    [{ position: 3, direction: 'sideways' }, SCRUB_REASONS.INVALID_DIRECTION],
    [{ position: 3, dt: -1 }, SCRUB_REASONS.INVALID_TIME],
    [{ position: 3, now: 'x' }, SCRUB_REASONS.INVALID_TIME],
    [{ position: 3, tracks: 'bad' }, SCRUB_REASONS.INVALID_TRACKS],
  ];
  for (const [input, reason] of cases) {
    const result = moveScrub(session, input);
    assert.equal(result.ok, false, JSON.stringify(input));
    assert.equal(result.reason, reason, JSON.stringify(input));
    assert.equal(result.session, session, JSON.stringify(input));
  }
  const nullInput = moveScrub(session, null);
  assert.equal(nullInput.reason, SCRUB_REASONS.INVALID_INPUT);
  const badSession = moveScrub({ version: 99 }, { position: 1 });
  assert.equal(badSession.reason, SCRUB_REASONS.INVALID_SESSION);
});

test('moveScrub infers direction from previous position', () => {
  const session = startedSession({ position: 5 });
  const forward = moveScrub(session, { position: 5.5, tracks: [{ id: 'a1', kind: 'audio' }] });
  assert.equal(forward.preview.direction, SCRUB_DIRECTIONS.FORWARD);

  const backward = moveScrub(forward.session, { position: 5.2, tracks: [{ id: 'a1', kind: 'audio' }] });
  assert.equal(backward.preview.direction, SCRUB_DIRECTIONS.BACKWARD);

  const stationary = moveScrub(backward.session, { position: 5.2, tracks: [{ id: 'a1', kind: 'audio' }] });
  assert.equal(stationary.preview.direction, SCRUB_DIRECTIONS.BACKWARD); // jitter keeps last direction
  assert.equal(stationary.duplicate, true);
});

test('moveScrub keeps previous direction on same-position pointer jitter', () => {
  const session = startedSession({ position: 5 });
  const first = moveScrub(session, { position: 5.4, tracks: [{ id: 'a1', kind: 'audio' }] });
  assert.equal(first.preview.direction, SCRUB_DIRECTIONS.FORWARD);
  const jitter = moveScrub(first.session, { position: 5.4, tracks: [{ id: 'a1', kind: 'audio' }] });
  assert.equal(jitter.ok, true);
  assert.equal(jitter.duplicate, true);
  assert.equal(jitter.preview.direction, SCRUB_DIRECTIONS.FORWARD);
  assert.equal(jitter.preview.shouldPlay, false);
});

test('moveScrub computes velocity from dt and explicit velocity wins', () => {
  const session = startedSession({ position: 4 });
  const fromDt = moveScrub(session, {
    position: 5,
    dt: 2,
    tracks: [{ id: 'a1', kind: 'audio' }],
  });
  assert.equal(fromDt.ok, true);
  close(fromDt.preview.velocity, 0.5);
  close(fromDt.preview.duration, 0.16 + 0.5 * 0.05);

  const explicit = moveScrub(session, {
    position: 5,
    dt: 2,
    velocity: 10,
    tracks: [{ id: 'a1', kind: 'audio' }],
  });
  close(explicit.preview.velocity, 10);
  close(explicit.preview.duration, 0.4);

  const fromNow = moveScrub(session, {
    position: 4.2,
    now: 150, // session.lastMoveAt is 100 from begin
    tracks: [{ id: 'a1', kind: 'audio' }],
  });
  close(fromNow.preview.velocity, 0.2 / 50);
  assert.equal(fromNow.session.lastMoveAt, 150);
});

test('moveScrub rapid moves issue increasing tokens, supersede previous, and report overlap', () => {
  const tracks = [{ id: 'a1', kind: 'audio' }];
  const session = startedSession({ position: 5 });
  const first = moveScrub(session, { position: 5.1, tracks });
  assert.equal(first.preview.token, 1);
  close(first.preview.segment.start, 5.06);
  close(first.preview.segment.end, 5.22);

  const second = moveScrub(first.session, { position: 5.2, tracks });
  assert.equal(second.preview.token, 2);
  assert.equal(second.preview.supersedesToken, 1);
  assert.equal(second.preview.replacedPrevious, true);
  assert.equal(second.preview.overlapsPrevious, true);
  assert.ok(second.preview.overlap);
  close(second.preview.overlap.start, 5.16);
  close(second.preview.overlap.end, 5.22);
  close(second.preview.overlap.duration, 0.06);
  assert.equal(second.event.stopPrevious, true);

  const third = moveScrub(second.session, { position: 5.3, tracks });
  assert.equal(third.preview.token, 3);
  assert.equal(third.preview.supersedesToken, 2);
  assert.equal(third.session.previewSeq, 3);
  assert.equal(third.session.lastPreview.token, 3);
  assert.equal(third.session.lastPreview.position, 5.3);
  assert.equal(third.session.moveCount, 3);
  // Only the last position is kept; no queue of previous previews.
  assert.deepEqual(Object.keys(third.session.lastPreview).sort(), [
    'audible',
    'direction',
    'end',
    'position',
    'start',
    'token',
    'trackIds',
  ]);
});

test('moveScrub dedupes repeated same-position events (no duplicate replay)', () => {
  const tracks = [{ id: 'a1', kind: 'audio' }];
  const session = startedSession({ position: 5 });
  const first = moveScrub(session, { position: 5.1, tracks });
  assert.equal(first.preview.token, 1);
  assert.equal(first.preview.shouldPlay, true);

  const dup = moveScrub(first.session, { position: 5.1, tracks, now: 120 });
  assert.equal(dup.ok, true);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.preview.duplicate, true);
  assert.equal(dup.preview.token, 1);
  assert.equal(dup.preview.shouldPlay, false);
  assert.equal(dup.preview.supersedesToken, null);
  assert.equal(dup.event.shouldPlay, false);
  assert.equal(dup.session.previewSeq, 1);
  assert.equal(dup.session.moveCount, 1);
  assert.equal(dup.session.duplicateMoveCount, 1);
  assert.deepEqual(dup.session.lastPreview, first.session.lastPreview);

  const next = moveScrub(dup.session, { position: 5.2, tracks });
  assert.equal(next.duplicate, false);
  assert.equal(next.preview.token, 2);
  assert.equal(next.session.moveCount, 2);
  assert.equal(next.session.duplicateMoveCount, 1);
});

test('moveScrub same position with changed audible tracks is not deduped', () => {
  const session = startedSession({ position: 5 });
  const muted = moveScrub(session, { position: 5.1, tracks: [{ id: 'a1', kind: 'audio', muted: true }] });
  assert.equal(muted.preview.audible, false);
  assert.equal(muted.preview.shouldPlay, false);
  const audible = moveScrub(muted.session, { position: 5.1, tracks: [{ id: 'a1', kind: 'audio' }] });
  assert.equal(audible.duplicate, false);
  assert.equal(audible.preview.token, 2);
  assert.equal(audible.preview.shouldPlay, true);
});

// ---------------------------------------------------------------------------
// Standalone preview window math
// ---------------------------------------------------------------------------

test('computeScrubAudioPreview builds direction-aware windows with default durations', () => {
  const tracks = [{ id: 'a1', kind: 'audio' }];
  const stationary = computeScrubAudioPreview({ position: 5, timeline: TIMELINE, tracks });
  assert.equal(stationary.ok, true);
  close(stationary.duration, 0.16);
  close(stationary.segment.start, 4.92);
  close(stationary.segment.end, 5.08);
  close(stationary.segment.before, 0.08);
  close(stationary.segment.after, 0.08);

  const forward = computeScrubAudioPreview({
    position: 5,
    direction: SCRUB_DIRECTIONS.FORWARD,
    timeline: TIMELINE,
    tracks,
  });
  close(forward.segment.start, 4.96);
  close(forward.segment.end, 5.12);
  close(forward.segment.before, 0.04);
  close(forward.segment.after, 0.12);

  const backward = computeScrubAudioPreview({
    position: 5,
    direction: SCRUB_DIRECTIONS.BACKWARD,
    timeline: TIMELINE,
    tracks,
  });
  close(backward.segment.start, 4.88);
  close(backward.segment.end, 5.04);
  close(backward.segment.before, 0.12);
  close(backward.segment.after, 0.04);
});

test('computeScrubAudioPreview scales duration with velocity and clamps min/max', () => {
  const tracks = [{ id: 'a1', kind: 'audio' }];
  const slow = computeScrubAudioPreview({ position: 5, velocity: 0, timeline: TIMELINE, tracks });
  const medium = computeScrubAudioPreview({ position: 5, velocity: 2, timeline: TIMELINE, tracks });
  const fast = computeScrubAudioPreview({ position: 5, velocity: 10, timeline: TIMELINE, tracks });
  close(slow.duration, 0.16);
  close(medium.duration, 0.26);
  close(fast.duration, 0.4);
  assert.ok(slow.duration >= DEFAULT_SCRUB_AUDIO_OPTIONS.minDuration);
  assert.ok(fast.duration <= DEFAULT_SCRUB_AUDIO_OPTIONS.maxDuration);
  close(fast.duration, DEFAULT_SCRUB_AUDIO_OPTIONS.maxDuration);

  const minOptions = { minDuration: 0.05, maxDuration: 0.3, baseDuration: 0.02 };
  const clampedMin = computeScrubAudioPreview({
    position: 5,
    velocity: 0,
    timeline: TIMELINE,
    tracks,
    options: minOptions,
  });
  close(clampedMin.duration, 0.05);
});

test('computeScrubAudioPreview infers velocity from previousPosition + dt', () => {
  const tracks = [{ id: 'a1', kind: 'audio' }];
  const preview = computeScrubAudioPreview({
    position: 5,
    previousPosition: 4,
    dt: 2,
    timeline: TIMELINE,
    tracks,
  });
  assert.equal(preview.ok, true);
  assert.equal(preview.direction, SCRUB_DIRECTIONS.FORWARD);
  close(preview.velocity, 0.5);
  close(preview.duration, 0.185);

  const backward = computeScrubAudioPreview({
    position: 4,
    previousPosition: 5,
    dt: 1,
    timeline: TIMELINE,
    tracks,
  });
  assert.equal(backward.direction, SCRUB_DIRECTIONS.BACKWARD);
  close(backward.velocity, 1);

  const zeroDt = computeScrubAudioPreview({
    position: 5,
    previousPosition: 4,
    dt: 0,
    timeline: TIMELINE,
    tracks,
  });
  close(zeroDt.velocity, 0);
  close(zeroDt.duration, 0.16);
});

test('computeScrubAudioPreview shifts windows inward at timeline start/end', () => {
  const tracks = [{ id: 'a1', kind: 'audio' }];
  const atStartForward = computeScrubAudioPreview({
    position: 0,
    direction: SCRUB_DIRECTIONS.FORWARD,
    timeline: TIMELINE,
    tracks,
  });
  close(atStartForward.segment.start, 0);
  close(atStartForward.segment.end, 0.16);
  assert.equal(atStartForward.segment.startClamped, true);
  close(atStartForward.duration, 0.16);
  assert.equal(atStartForward.segment.belowMin, false);

  const atEndBackward = computeScrubAudioPreview({
    position: 10,
    direction: SCRUB_DIRECTIONS.BACKWARD,
    timeline: TIMELINE,
    tracks,
  });
  close(atEndBackward.segment.start, 9.84);
  close(atEndBackward.segment.end, 10);
  assert.equal(atEndBackward.segment.endClamped, true);

  const atEndForward = computeScrubAudioPreview({
    position: 10,
    direction: SCRUB_DIRECTIONS.FORWARD,
    timeline: TIMELINE,
    tracks,
  });
  close(atEndForward.segment.start, 9.84);
  close(atEndForward.segment.end, 10);

  const atStartBackward = computeScrubAudioPreview({
    position: 0,
    direction: SCRUB_DIRECTIONS.BACKWARD,
    timeline: TIMELINE,
    tracks,
  });
  close(atStartBackward.segment.start, 0);
  close(atStartBackward.segment.end, 0.16);
});

test('computeScrubAudioPreview clamps requested position outside the timeline', () => {
  const tracks = [{ id: 'a1', kind: 'audio' }];
  const above = computeScrubAudioPreview({ position: 50, timeline: TIMELINE, tracks });
  assert.equal(above.position, 10);
  assert.equal(above.requestedPosition, 50);
  assert.equal(above.clamped, true);
  close(above.segment.end, 10);

  const below = computeScrubAudioPreview({ position: -3, timeline: TIMELINE, tracks });
  assert.equal(below.position, 0);
  assert.equal(below.clamped, true);
  close(below.segment.start, 0);

  const inRange = computeScrubAudioPreview({ position: 4, timeline: TIMELINE, tracks });
  assert.equal(inRange.clamped, false);
});

test('computeScrubAudioPreview shortens window when timeline is shorter than desired', () => {
  const tracks = [{ id: 'a1', kind: 'audio' }];
  const short = computeScrubAudioPreview({
    position: 0.05,
    timeline: { start: 0, end: 0.1 },
    tracks,
  });
  assert.equal(short.ok, true);
  close(short.segment.start, 0);
  close(short.segment.end, 0.1);
  close(short.duration, 0.1);
  assert.equal(short.segment.shortened, true);
  assert.equal(short.segment.belowMin, false);

  const tiny = computeScrubAudioPreview({
    position: 0.02,
    timeline: { start: 0, end: 0.05 },
    tracks,
  });
  close(tiny.duration, 0.05);
  assert.equal(tiny.segment.shortened, true);
  assert.equal(tiny.segment.belowMin, true);
  assert.equal(tiny.audible, true);
});

test('computeScrubAudioPreview handles empty timeline without throwing', () => {
  const tracks = [{ id: 'a1', kind: 'audio' }];
  const preview = computeScrubAudioPreview({
    position: 0,
    timeline: { start: 0, end: 0 },
    tracks,
  });
  assert.equal(preview.ok, true);
  assert.equal(preview.active, false);
  assert.equal(preview.audible, false);
  assert.equal(preview.reason, SCRUB_REASONS.EMPTY_TIMELINE);
  assert.equal(preview.duration, 0);
  assert.equal(preview.shouldPlay, false);
  assert.equal(preview.segment.empty, true);
});

test('computeScrubAudioPreview supports unbounded timeline end', () => {
  const tracks = [{ id: 'a1', kind: 'audio' }];
  const preview = computeScrubAudioPreview({
    position: 100,
    direction: SCRUB_DIRECTIONS.FORWARD,
    tracks,
  });
  assert.equal(preview.ok, true);
  close(preview.segment.start, 99.96);
  close(preview.segment.end, 100.12);
});

test('computeScrubAudioPreview respects behindRatio extremes', () => {
  const tracks = [{ id: 'a1', kind: 'audio' }];
  const zeroBehind = computeScrubAudioPreview({
    position: 5,
    direction: SCRUB_DIRECTIONS.FORWARD,
    timeline: TIMELINE,
    tracks,
    options: { behindRatio: 0 },
  });
  close(zeroBehind.segment.start, 5);
  close(zeroBehind.segment.end, 5.16);

  const fullBehind = computeScrubAudioPreview({
    position: 5,
    direction: SCRUB_DIRECTIONS.FORWARD,
    timeline: TIMELINE,
    tracks,
    options: { behindRatio: 1 },
  });
  close(fullBehind.segment.start, 4.84);
  close(fullBehind.segment.end, 5);
});

// ---------------------------------------------------------------------------
// Track filtering
// ---------------------------------------------------------------------------

test('computeScrubAudioPreview excludes muted, locked, non-audio, and invalid tracks', () => {
  const preview = computeScrubAudioPreview({
    position: 5,
    timeline: TIMELINE,
    tracks: makeTracks(),
  });
  assert.equal(preview.ok, true);
  assert.equal(preview.audible, true);
  assert.equal(preview.active, true);
  assert.equal(preview.reason, null);
  assert.deepEqual(preview.tracks.map((t) => t.trackId), ['a1', 'v1']);
  assert.deepEqual(preview.highlights.map((h) => h.trackId), ['a1', 'v1']);
  assert.deepEqual(preview.visual.waveform.trackIds, ['a1', 'v1']);
  assert.deepEqual(preview.skippedTracks, [
    { trackId: 'a2', index: 1, reason: SCRUB_SKIP_REASONS.MUTED_TRACK },
    { trackId: 'a3', index: 2, reason: SCRUB_SKIP_REASONS.LOCKED_TRACK },
    { trackId: 's1', index: 4, reason: SCRUB_SKIP_REASONS.NON_AUDIO_TRACK },
    { trackId: 'a4', index: 5, reason: SCRUB_SKIP_REASONS.LOCKED_TRACK },
    { trackId: 'a5', index: 6, reason: SCRUB_SKIP_REASONS.NON_AUDIO_TRACK },
  ]);
  for (const track of preview.tracks) {
    close(track.start, preview.segment.start);
    close(track.end, preview.segment.end);
    close(track.duration, preview.duration);
  }
});

test('computeScrubAudioPreview handles no tracks / all inaudible tracks', () => {
  const empty = computeScrubAudioPreview({ position: 5, timeline: TIMELINE, tracks: [] });
  assert.equal(empty.ok, true);
  assert.equal(empty.audible, false);
  assert.equal(empty.active, false);
  assert.equal(empty.reason, SCRUB_REASONS.NO_TRACKS);
  assert.equal(empty.shouldPlay, false);

  const missing = computeScrubAudioPreview({ position: 5, timeline: TIMELINE });
  assert.equal(missing.ok, true);
  assert.equal(missing.reason, SCRUB_REASONS.NO_TRACKS);
  assert.equal(missing.audible, false);

  const allMuted = computeScrubAudioPreview({
    position: 5,
    timeline: TIMELINE,
    tracks: [
      { id: 'a1', kind: 'audio', muted: true },
      { id: 'a2', kind: 'audio', locked: true },
    ],
  });
  assert.equal(allMuted.ok, true);
  assert.equal(allMuted.audible, false);
  assert.equal(allMuted.reason, SCRUB_REASONS.NO_AUDIBLE_TRACKS);
  assert.equal(allMuted.skippedTracks.length, 2);
  assert.equal(allMuted.shouldPlay, false);
});

test('computeScrubAudioPreview rejects non-array tracks and skips malformed track entries', () => {
  const invalid = computeScrubAudioPreview({ position: 5, timeline: TIMELINE, tracks: 'a1' });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, SCRUB_REASONS.INVALID_TRACKS);

  const preview = computeScrubAudioPreview({
    position: 5,
    timeline: TIMELINE,
    tracks: [null, { kind: 'audio' }, { id: 'a1', kind: 'audio' }, 7],
  });
  assert.equal(preview.ok, true);
  assert.deepEqual(preview.tracks.map((t) => t.trackId), ['a1']);
  assert.deepEqual(
    preview.skippedTracks.map((t) => t.reason),
    [
      SCRUB_SKIP_REASONS.INVALID_TRACK,
      SCRUB_SKIP_REASONS.INVALID_TRACK,
      SCRUB_SKIP_REASONS.INVALID_TRACK,
    ],
  );
});

test('computeScrubAudioPreview highlights overlapping clips and skips muted/locked clips', () => {
  const preview = computeScrubAudioPreview({
    position: 5,
    timeline: TIMELINE,
    tracks: [
      {
        id: 'a1',
        kind: 'audio',
        clips: [
          { id: 'c1', start: 4, end: 5 },
          { id: 'c2', start: 5.02, end: 5.1 },
          { id: 'c3', start: 5.05, end: 5.2, muted: true },
          { id: 'c4', start: 4.5, end: 5.5, locked: true },
          { id: 'c5', start: 5.5, end: 6 },
          { id: 'c6', start: 5, duration: 0.05 },
        ],
      },
    ],
  });
  assert.equal(preview.ok, true);
  const [track] = preview.tracks;
  assert.deepEqual(track.clips.map((c) => c.clipId), ['c1', 'c2', 'c6']);
  close(track.clips[0].start, 4.92);
  close(track.clips[0].end, 5);
  close(track.clips[1].start, 5.02);
  close(track.clips[1].end, 5.08);
  close(track.clips[2].start, 5);
  close(track.clips[2].end, 5.05);
  assert.deepEqual(preview.skippedClips, [
    { trackId: 'a1', clipId: 'c3', reason: SCRUB_SKIP_REASONS.MUTED_CLIP },
    { trackId: 'a1', clipId: 'c4', reason: SCRUB_SKIP_REASONS.LOCKED_CLIP },
  ]);
});

// ---------------------------------------------------------------------------
// endScrub / cancelScrub
// ---------------------------------------------------------------------------

test('endScrub restores playing state and keeps final position', () => {
  const session = startedSession({ position: 2, playing: true });
  const moved = moveScrub(session, {
    position: 4,
    tracks: [{ id: 'a1', kind: 'audio' }],
  });
  const result = endScrub(moved.session, { position: 4.5, now: 300 });
  assert.equal(result.ok, true);
  const { session: ended, event, playback } = result;
  assert.equal(ended.phase, SCRUB_PHASES.ENDED);
  assert.equal(ended.position, 4.5);
  assert.equal(ended.lastPosition, 4.5);
  assert.equal(ended.playing, true);
  assert.equal(ended.wasPlaying, true);
  assert.equal(ended.pausedForScrub, false);
  assert.equal(ended.lastPreview, null);
  assert.equal(event.type, 'scrub-end');
  assert.equal(event.resumePlayback, true);
  assert.equal(event.stopPreview, true);
  assert.equal(event.token, moved.preview.token);
  assert.equal(event.position, 4.5);
  assert.deepEqual(playback, { playing: true, position: 4.5 });
});

test('endScrub keeps playback paused when scrub started paused', () => {
  const session = startedSession({ position: 2, playing: false });
  const result = endScrub(session);
  assert.equal(result.ok, true);
  assert.equal(result.session.playing, false);
  assert.equal(result.event.resumePlayback, false);
  assert.deepEqual(result.playback, { playing: false, position: 2 });
});

test('endScrub clamps final position and rejects invalid input', () => {
  const session = startedSession({ position: 2 });
  const clamped = endScrub(session, { position: 99 });
  assert.equal(clamped.ok, true);
  assert.equal(clamped.session.position, 10);

  const badPos = endScrub(session, { position: Number.NaN });
  assert.equal(badPos.ok, false);
  assert.equal(badPos.reason, SCRUB_REASONS.INVALID_POSITION);
  assert.equal(badPos.session, session);

  const badInput = endScrub(session, null);
  assert.equal(badInput.reason, SCRUB_REASONS.INVALID_INPUT);

  const badNow = endScrub(session, { now: 'x' });
  assert.equal(badNow.reason, SCRUB_REASONS.INVALID_TIME);

  const notScrubbing = endScrub(createScrubSession({ timeline: TIMELINE }).session);
  assert.equal(notScrubbing.reason, SCRUB_REASONS.NOT_SCRUBBING);
  const badSession = endScrub(undefined);
  assert.equal(badSession.reason, SCRUB_REASONS.INVALID_SESSION);
});

test('cancelScrub restores start position and original playback state', () => {
  const session = startedSession({ position: 2, playing: true });
  const moved = moveScrub(session, {
    position: 6,
    tracks: [{ id: 'a1', kind: 'audio' }],
  });
  assert.equal(moved.session.position, 6);
  const result = cancelScrub(moved.session, { now: 400 });
  assert.equal(result.ok, true);
  const { session: cancelled, event, playback } = result;
  assert.equal(cancelled.phase, SCRUB_PHASES.CANCELLED);
  assert.equal(cancelled.position, 2);
  assert.equal(cancelled.lastPosition, 2);
  assert.equal(cancelled.playing, true);
  assert.equal(cancelled.pausedForScrub, false);
  assert.equal(cancelled.lastPreview, null);
  assert.equal(event.type, 'scrub-cancel');
  assert.equal(event.position, 2);
  assert.equal(event.previousPosition, 6);
  assert.equal(event.resumePlayback, true);
  assert.equal(event.stopPreview, true);
  assert.equal(event.token, moved.preview.token);
  assert.deepEqual(playback, { playing: true, position: 2 });
});

test('cancelScrub restores paused playback when scrub started paused', () => {
  const session = startedSession({ position: 2, playing: false });
  const moved = moveScrub(session, { position: 7, tracks: [] });
  const result = cancelScrub(moved.session);
  assert.equal(result.ok, true);
  assert.equal(result.session.playing, false);
  assert.equal(result.session.position, 2);
  assert.equal(result.event.resumePlayback, false);
});

test('cancelScrub rejects non-scrubbing sessions and invalid input', () => {
  const idle = createScrubSession({ timeline: TIMELINE }).session;
  assert.equal(cancelScrub(idle).reason, SCRUB_REASONS.NOT_SCRUBBING);
  assert.equal(cancelScrub(null).reason, SCRUB_REASONS.INVALID_SESSION);

  const session = startedSession();
  assert.equal(cancelScrub(session, null).ok, true); // null input allowed as no options
  const badInput = cancelScrub(startedSession(), 'x');
  assert.equal(badInput.reason, SCRUB_REASONS.INVALID_INPUT);
  const badNow = cancelScrub(startedSession(), { now: 'x' });
  assert.equal(badNow.reason, SCRUB_REASONS.INVALID_TIME);
});

test('a new scrub after end captures the current (restored) playback state', () => {
  const first = startedSession({ position: 2, playing: true });
  const ended = endScrub(first, { position: 4 });
  assert.equal(ended.session.playing, true);
  const secondBegin = beginScrub(ended.session, { now: 500 });
  assert.equal(secondBegin.ok, true);
  assert.equal(secondBegin.session.wasPlaying, true);
  assert.equal(secondBegin.session.startPosition, 4);
  const secondCancel = cancelScrub(secondBegin.session);
  assert.equal(secondCancel.ok, true);
  assert.equal(secondCancel.session.position, 4);
  assert.equal(secondCancel.session.playing, true);
});

test('getScrubPlayback reports idle/scrubbing/ended state and rejects bad sessions', () => {
  const idle = createScrubSession({ position: 1, playing: true, timeline: TIMELINE }).session;
  const idleSnap = getScrubPlayback(idle);
  assert.equal(idleSnap.ok, true);
  assert.equal(idleSnap.scrubbing, false);
  assert.equal(idleSnap.playing, true);
  assert.equal(idleSnap.position, 1);

  const scrubbing = beginScrub(idle, { position: 3 });
  const scrubSnap = getScrubPlayback(scrubbing.session);
  assert.equal(scrubSnap.scrubbing, true);
  assert.equal(scrubSnap.playing, false);
  assert.equal(scrubSnap.wasPlaying, true);
  assert.equal(scrubSnap.startPosition, 3);

  assert.equal(getScrubPlayback({ version: 2 }).reason, SCRUB_REASONS.INVALID_SESSION);
});

// ---------------------------------------------------------------------------
// Immutability / serialization / visual hints
// ---------------------------------------------------------------------------

test('all transitions are pure and never mutate frozen inputs', () => {
  const tracks = deepFreeze(makeTracks());
  const created = createScrubSession({ position: 2, playing: true, timeline: TIMELINE, scrubId: 'frozen' });
  const frozenIdle = deepFreeze(structuredClone(created.session));
  const begun = beginScrub(frozenIdle, { now: 10 });
  assert.equal(begun.ok, true);
  const frozenScrubbing = deepFreeze(structuredClone(begun.session));
  const moved = moveScrub(frozenScrubbing, { position: 3, now: 20, tracks });
  assert.equal(moved.ok, true);
  assert.equal(frozenScrubbing.position, 2);
  assert.equal(frozenScrubbing.previewSeq, 0);
  assert.equal(frozenScrubbing.lastPreview, null);
  const frozenMoved = deepFreeze(structuredClone(moved.session));
  const ended = endScrub(frozenMoved, { now: 30 });
  assert.equal(ended.ok, true);
  assert.equal(frozenMoved.phase, SCRUB_PHASES.SCRUBBING);
  const cancelled = cancelScrub(deepFreeze(structuredClone(begun.session)), { now: 40 });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.session.position, 2);
});

test('sessions survive JSON round-trip and continue token sequencing', () => {
  const session = startedSession({ position: 2 });
  const moved = moveScrub(session, { position: 3, tracks: [{ id: 'a1', kind: 'audio' }] });
  assert.equal(moved.preview.token, 1);
  const restored = JSON.parse(JSON.stringify(moved.session));
  const next = moveScrub(restored, { position: 4, tracks: [{ id: 'a1', kind: 'audio' }] });
  assert.equal(next.ok, true);
  assert.equal(next.preview.token, 2);
  assert.equal(next.preview.supersedesToken, 1);
  const ended = endScrub(next.session);
  assert.equal(ended.ok, true);
  assert.equal(ended.session.playing, true);
});

test('preview exposes icon-first visual hints without text labels', () => {
  const audible = computeScrubAudioPreview({
    position: 5,
    timeline: TIMELINE,
    tracks: [{ id: 'a1', kind: 'audio' }],
  });
  assert.equal(audible.visual.mode, 'icon');
  assert.equal(audible.visual.showText, false);
  assert.equal(audible.visual.playhead.visible, true);
  assert.equal(audible.visual.playhead.position, 5);
  assert.equal(audible.visual.playhead.icon, SCRUB_AUDIO_ICONS.PLAYHEAD);
  assert.equal(audible.visual.waveform.highlighted, true);
  assert.equal(audible.visual.waveform.icon, SCRUB_AUDIO_ICONS.WAVEFORM);
  close(audible.visual.waveform.start, 4.92);
  close(audible.visual.waveform.end, 5.08);
  assert.deepEqual(audible.visual.waveform.trackIds, ['a1']);

  const muted = computeScrubAudioPreview({
    position: 5,
    timeline: TIMELINE,
    tracks: [{ id: 'a1', kind: 'audio', muted: true }],
  });
  assert.equal(muted.visual.waveform.highlighted, false);
  assert.deepEqual(muted.visual.waveform.trackIds, []);
});

test('dedupeKey is stable for identical previews and differs on position/tracks', () => {
  const tracks = [{ id: 'a1', kind: 'audio' }];
  const a = computeScrubAudioPreview({ position: 5, timeline: TIMELINE, tracks });
  const b = computeScrubAudioPreview({ position: 5, timeline: TIMELINE, tracks });
  const c = computeScrubAudioPreview({ position: 5.5, timeline: TIMELINE, tracks });
  const d = computeScrubAudioPreview({ position: 5, timeline: TIMELINE, tracks: [{ id: 'a2', kind: 'audio' }] });
  assert.equal(a.dedupeKey, b.dedupeKey);
  assert.notEqual(a.dedupeKey, c.dedupeKey);
  assert.notEqual(a.dedupeKey, d.dedupeKey);
});

test('computeScrubAudioPreview defends against invalid input', () => {
  const tracks = [{ id: 'a1', kind: 'audio' }];
  assert.equal(computeScrubAudioPreview(null).reason, SCRUB_REASONS.INVALID_INPUT);
  assert.equal(computeScrubAudioPreview([]).reason, SCRUB_REASONS.INVALID_INPUT);
  assert.equal(computeScrubAudioPreview({ position: 5, timeline: 'bad' }).reason, SCRUB_REASONS.INVALID_TIMELINE);
  assert.equal(
    computeScrubAudioPreview({ position: 5, timeline: { start: 4, end: 1 } }).reason,
    SCRUB_REASONS.INVALID_TIMELINE,
  );
  assert.equal(computeScrubAudioPreview({ timeline: TIMELINE }).reason, SCRUB_REASONS.INVALID_POSITION);
  assert.equal(
    computeScrubAudioPreview({ position: '5', timeline: TIMELINE }).reason,
    SCRUB_REASONS.INVALID_POSITION,
  );
  assert.equal(
    computeScrubAudioPreview({ position: 5, previousPosition: Number.NaN, timeline: TIMELINE }).reason,
    SCRUB_REASONS.INVALID_POSITION,
  );
  assert.equal(
    computeScrubAudioPreview({ position: 5, direction: 'up', timeline: TIMELINE }).reason,
    SCRUB_REASONS.INVALID_DIRECTION,
  );
  assert.equal(
    computeScrubAudioPreview({ position: 5, velocity: -2, timeline: TIMELINE }).reason,
    SCRUB_REASONS.INVALID_VELOCITY,
  );
  assert.equal(
    computeScrubAudioPreview({ position: 5, velocity: Number.POSITIVE_INFINITY, timeline: TIMELINE }).reason,
    SCRUB_REASONS.INVALID_VELOCITY,
  );
  assert.equal(
    computeScrubAudioPreview({ position: 5, dt: -1, timeline: TIMELINE }).reason,
    SCRUB_REASONS.INVALID_TIME,
  );
  assert.equal(
    computeScrubAudioPreview({ position: 5, timeline: TIMELINE, tracks: {} }).reason,
    SCRUB_REASONS.INVALID_TRACKS,
  );
  // Valid minimal call still works.
  const ok = computeScrubAudioPreview({ position: 5, timeline: TIMELINE, tracks });
  assert.equal(ok.ok, true);
});

// ---------------------------------------------------------------------------
// AI / API commands and recipes
// ---------------------------------------------------------------------------

test('executeScrubAudioCommand runs create/begin/move/end with same results as direct calls', () => {
  const tracks = makeTracks();
  const created = executeScrubAudioCommand(
    {},
    {
      op: 'scrub.create',
      params: { scrubId: 'ai', position: 2, playing: true, timeline: TIMELINE, now: 100 },
    },
  );
  assert.equal(created.ok, true);
  assert.equal(created.op, 'scrub.create');
  assert.equal(created.session.phase, SCRUB_PHASES.IDLE);
  assert.equal(created.session.scrubId, 'ai');

  const begun = executeScrubAudioCommand(
    { session: created.session },
    { op: 'scrub.begin', params: { position: 2, now: 100 } },
  );
  assert.equal(begun.ok, true);
  assert.equal(begun.session.phase, SCRUB_PHASES.SCRUBBING);
  assert.equal(begun.session.wasPlaying, true);

  const moved = executeScrubAudioCommand(
    { session: begun.session, tracks },
    { op: 'scrub.move', params: { position: 3, now: 150 } },
  );
  assert.equal(moved.ok, true);
  assert.equal(moved.preview.token, 1);
  assert.equal(moved.preview.direction, SCRUB_DIRECTIONS.FORWARD);
  assert.deepEqual(moved.preview.highlights.map((h) => h.trackId), ['a1', 'v1']);

  const ended = executeScrubAudioCommand(
    { session: moved.session },
    { op: 'scrub.end', params: { position: 3.2, now: 200 } },
  );
  assert.equal(ended.ok, true);
  assert.equal(ended.session.phase, SCRUB_PHASES.ENDED);
  assert.equal(ended.session.playing, true);
  assert.equal(ended.session.position, 3.2);
});

test('executeScrubAudioCommand accepts short op names, auto-creates on begin, and supports cancel', () => {
  const begun = executeScrubAudioCommand(
    { timeline: TIMELINE, position: 1, playing: true, scrubId: 'auto' },
    { op: 'begin' },
  );
  assert.equal(begun.ok, true);
  assert.equal(begun.op, 'scrub.begin');
  assert.equal(begun.session.phase, SCRUB_PHASES.SCRUBBING);
  assert.equal(begun.session.wasPlaying, true);

  const moved = executeScrubAudioCommand(
    { session: begun.session, tracks: [{ id: 'a1', kind: 'audio' }] },
    { op: 'move', params: { position: 4 } },
  );
  assert.equal(moved.ok, true);

  const cancelled = executeScrubAudioCommand({ session: moved.session }, { op: 'cancel' });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.session.phase, SCRUB_PHASES.CANCELLED);
  assert.equal(cancelled.session.position, 1);
  assert.equal(cancelled.session.playing, true);
});

test('executeScrubAudioCommand preview is standalone and does not mutate session', () => {
  const session = startedSession({ position: 2 });
  const result = executeScrubAudioCommand(
    { session, tracks: [{ id: 'a1', kind: 'audio' }], timeline: TIMELINE },
    { op: 'scrub.preview', params: { position: 6, direction: 'forward', velocity: 2 } },
  );
  assert.equal(result.ok, true);
  assert.equal(result.session, session);
  close(result.preview.duration, 0.26);
  close(result.preview.segment.start, 6 - 0.26 * 0.25);
  assert.equal(session.position, 2);
});

test('executeScrubAudioCommand rejects invalid commands/input and propagates failures', () => {
  assert.equal(executeScrubAudioCommand(null, { op: 'begin' }).reason, SCRUB_REASONS.INVALID_INPUT);
  assert.equal(executeScrubAudioCommand({}, null).reason, SCRUB_REASONS.INVALID_COMMAND);
  assert.equal(executeScrubAudioCommand({}, []).reason, SCRUB_REASONS.INVALID_COMMAND);
  assert.equal(executeScrubAudioCommand({}, { op: 'scrub.jump' }).reason, SCRUB_REASONS.UNKNOWN_OP);
  assert.equal(executeScrubAudioCommand({}, { op: 42 }).reason, SCRUB_REASONS.UNKNOWN_OP);
  assert.equal(
    executeScrubAudioCommand({}, { op: 'scrub.move', params: { position: 1 } }).reason,
    SCRUB_REASONS.INVALID_SESSION,
  );
  assert.equal(
    executeScrubAudioCommand({}, { op: 'scrub.end' }).reason,
    SCRUB_REASONS.INVALID_SESSION,
  );
  const badPreview = executeScrubAudioCommand(
    { timeline: TIMELINE },
    { op: 'scrub.preview', params: { position: 'x' } },
  );
  assert.equal(badPreview.ok, false);
  assert.equal(badPreview.reason, SCRUB_REASONS.INVALID_POSITION);

  const badBegin = executeScrubAudioCommand(
    { timeline: TIMELINE, position: 1 },
    { op: 'scrub.begin', params: { position: Number.NaN } },
  );
  assert.equal(badBegin.ok, false);
  assert.equal(badBegin.reason, SCRUB_REASONS.INVALID_POSITION);
});

test('runScrubAudioRecipe runs begin/move/move/end and threads session/previews', () => {
  const result = runScrubAudioRecipe(
    {
      timeline: TIMELINE,
      scrubId: 'recipe',
      position: 1,
      playing: true,
      tracks: [{ id: 'a1', kind: 'audio' }],
    },
    [
      { op: 'scrub.begin', params: { now: 100 } },
      { op: 'scrub.move', params: { position: 1.1, now: 100 } },
      { op: 'scrub.move', params: { position: 1.3, now: 120 } },
      { op: 'scrub.end', params: { now: 200 } },
    ],
  );
  assert.equal(result.ok, true);
  assert.equal(result.results.length, 4);
  assert.deepEqual(result.results.map((r) => r.op), [
    'scrub.begin',
    'scrub.move',
    'scrub.move',
    'scrub.end',
  ]);
  assert.equal(result.results.every((r) => r.ok), true);
  assert.equal(result.results[1].preview.token, 1);
  assert.equal(result.results[2].preview.token, 2);
  assert.equal(result.results[2].preview.supersedesToken, 1);
  assert.equal(result.preview.token, 2);
  assert.equal(result.session.phase, SCRUB_PHASES.ENDED);
  assert.equal(result.session.position, 1.3);
  assert.equal(result.session.playing, true);
  assert.deepEqual(result.events.map((e) => e.type), [
    'scrub-start',
    'scrub-move',
    'scrub-move',
    'scrub-end',
  ]);
});

test('runScrubAudioRecipe supports cancel and explicit create step', () => {
  const cancelled = runScrubAudioRecipe(
    { timeline: TIMELINE, position: 2, playing: false, tracks: [] },
    [
      { op: 'begin' },
      { op: 'move', params: { position: 5 } },
      { op: 'cancel' },
    ],
  );
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.session.phase, SCRUB_PHASES.CANCELLED);
  assert.equal(cancelled.session.position, 2);
  assert.equal(cancelled.session.playing, false);

  const created = runScrubAudioRecipe(
    { tracks: [{ id: 'a1', kind: 'audio' }] },
    [
      { op: 'scrub.create', params: { scrubId: 'r2', position: 1, playing: true, timeline: TIMELINE } },
      { op: 'scrub.begin', params: { now: 10 } },
      { op: 'scrub.move', params: { position: 2, now: 20 } },
      { op: 'scrub.end' },
    ],
  );
  assert.equal(created.ok, true);
  assert.equal(created.session.scrubId, 'r2');
  assert.equal(created.session.phase, SCRUB_PHASES.ENDED);
  assert.equal(created.session.position, 2);
  assert.equal(created.preview.token, 1);
});

test('runScrubAudioRecipe stops at the first failing step and validates recipe shape', () => {
  const failed = runScrubAudioRecipe(
    { timeline: TIMELINE, position: 1, playing: true },
    [
      { op: 'begin' },
      { op: 'move', params: { position: Number.NaN } },
      { op: 'end' },
    ],
  );
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, SCRUB_REASONS.INVALID_POSITION);
  assert.equal(failed.failedStep, 1);
  assert.equal(failed.results.length, 2);
  assert.equal(failed.session.phase, SCRUB_PHASES.SCRUBBING);

  const unknown = runScrubAudioRecipe({ timeline: TIMELINE }, [{ op: 'scrub.nope' }]);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, SCRUB_REASONS.UNKNOWN_OP);
  assert.equal(unknown.failedStep, 0);

  const badStep = runScrubAudioRecipe({ timeline: TIMELINE }, [{ op: 'begin' }, { params: {} }]);
  assert.equal(badStep.ok, false);
  assert.equal(badStep.reason, SCRUB_REASONS.INVALID_RECIPE);
  assert.equal(badStep.failedStep, 1);

  assert.equal(runScrubAudioRecipe({}, []).reason, SCRUB_REASONS.INVALID_RECIPE);
  assert.equal(runScrubAudioRecipe({}, null).reason, SCRUB_REASONS.INVALID_RECIPE);
  assert.equal(runScrubAudioRecipe(null, [{ op: 'begin' }]).reason, SCRUB_REASONS.INVALID_INPUT);
});

test('full scrub flow matches the Sunday evening timeline editing scenario', () => {
  // User drags the playhead while a clip is playing, scrubs across a muted
  // track and a locked track, releases, and playback resumes at the final spot.
  const tracks = [
    { id: 'video-1', kind: 'video_primary' },
    { id: 'audio-voice', kind: 'audio_voice' },
    { id: 'audio-music', kind: 'audio_music', muted: true },
    { id: 'audio-locked', kind: 'audio_voice', locked: true },
  ];
  const created = createScrubSession({ position: 1, playing: true, timeline: { start: 0, end: 12 } });
  assert.equal(created.ok, true);
  const begun = beginScrub(created.session, { position: 1, now: 1000 });
  assert.equal(begun.session.playing, false);
  assert.equal(begun.event.pausedPlayback, true);

  let session = begun.session;
  const positions = [1.2, 1.25, 1.9, 2.4, 2.41, 2.45];
  let last;
  for (let i = 0; i < positions.length; i += 1) {
    last = moveScrub(session, {
      position: positions[i],
      now: 1000 + i * 16,
      tracks,
    });
    assert.equal(last.ok, true);
    assert.equal(last.preview.visual.mode, 'icon');
    assert.deepEqual(last.preview.highlights.map((h) => h.trackId), ['video-1', 'audio-voice']);
    session = last.session;
  }
  assert.equal(last.preview.token, 6);
  assert.equal(session.lastPreview.position, 2.45);
  assert.equal(session.lastPreview.token, 6);

  const ended = endScrub(session, { now: 1200 });
  assert.equal(ended.ok, true);
  assert.equal(ended.session.playing, true);
  assert.equal(ended.session.position, 2.45);
  assert.equal(ended.event.resumePlayback, true);
  assert.equal(ended.event.stopPreview, true);
});
