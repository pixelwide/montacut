import test from 'node:test';
import assert from 'node:assert/strict';

import createDefault, {
  PlayheadPreviewControl,
  createPlayheadPreviewControl,
  executeCommand,
  normalizeLoop,
  isValidSpeed,
  clampPosition,
  PLAYBACK_STATES,
  PLAYBACK_SPEEDS,
  MIN_SPEED,
  MAX_SPEED,
  DEFAULT_FPS,
} from '../src/modules/playhead-preview-control.mjs';

function approx(actual, expected, epsilon = 1e-9) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
}

function create(options = {}) {
  return createPlayheadPreviewControl({ duration: 10, fps: 30, ...options });
}

// ---- initialization --------------------------------------------------------

test('defaults: stopped at 0 with duration 0, fps 30, speed 1, no loop', () => {
  const control = createPlayheadPreviewControl();
  assert.deepEqual(control.snapshot(), {
    state: 'stopped',
    position: 0,
    frame: 0,
    duration: 0,
    fps: DEFAULT_FPS,
    speed: 1,
    loop: null,
    isPlaying: false,
    isPaused: false,
    isStopped: true,
    atEnd: false,
    progress: 0,
  });
});

test('default export and class factory produce the same control', () => {
  const a = createDefault({ duration: 5 });
  const b = new PlayheadPreviewControl({ duration: 5 });
  assert.ok(a instanceof PlayheadPreviewControl);
  assert.deepEqual(a.snapshot(), b.snapshot());
});

test('initial options are sanitized and clamped', () => {
  const control = createPlayheadPreviewControl({
    duration: -5,
    fps: 0,
    speed: 99,
    position: 7,
    loop: { start: 5, end: 1 },
    state: 'bogus',
  });
  const snap = control.snapshot();
  assert.equal(snap.duration, 0);
  assert.equal(snap.fps, DEFAULT_FPS);
  assert.equal(snap.speed, 1);
  assert.equal(snap.position, 0);
  assert.equal(snap.loop, null);
  assert.equal(snap.state, 'stopped');
});

test('initial position, loop, speed and state are respected when valid', () => {
  const control = createPlayheadPreviewControl({
    duration: 20,
    fps: 25,
    speed: 2,
    position: 8,
    loop: { start: 4, end: 12 },
    state: 'paused',
  });
  const snap = control.snapshot();
  assert.equal(snap.state, 'paused');
  assert.equal(snap.position, 8);
  assert.equal(snap.frame, 200);
  assert.equal(snap.speed, 2);
  assert.deepEqual(snap.loop, { start: 4, end: 12 });
});

// ---- transport transitions -------------------------------------------------

test('play -> pause -> play -> stop transitions', () => {
  const control = create();
  assert.equal(control.play().state, PLAYBACK_STATES.PLAYING);
  assert.equal(control.pause().state, PLAYBACK_STATES.PAUSED);
  assert.equal(control.play().state, PLAYBACK_STATES.PLAYING);
  const stopped = control.stop();
  assert.equal(stopped.state, PLAYBACK_STATES.STOPPED);
  assert.equal(stopped.position, 0);
});

test('pause and stop are no-ops from non-matching states where appropriate', () => {
  const control = create();
  assert.equal(control.pause().state, 'stopped');
  control.seek(3);
  assert.equal(control.pause().state, 'stopped');
  assert.equal(control.snapshot().position, 3);
  assert.equal(control.stop().position, 0);
});

test('togglePlay alternates between playing and paused', () => {
  const control = create();
  assert.equal(control.togglePlay().state, 'playing');
  assert.equal(control.togglePlay().state, 'paused');
  assert.equal(control.togglePlay().state, 'playing');
});

test('play with zero duration remains stopped at 0', () => {
  const control = createPlayheadPreviewControl({ duration: 0 });
  const snap = control.play();
  assert.equal(snap.state, 'stopped');
  assert.equal(snap.position, 0);
});

test('play after reaching the end restarts from 0', () => {
  const control = create({ duration: 2 });
  control.play();
  const ended = control.tick(5);
  assert.equal(ended.state, 'stopped');
  assert.equal(ended.position, 2);
  assert.equal(ended.atEnd, true);
  const replay = control.play();
  assert.equal(replay.state, 'playing');
  assert.equal(replay.position, 0);
});

// ---- tick / time progression ----------------------------------------------

test('tick advances position by delta * speed while playing', () => {
  const control = create({ duration: 10, speed: 2 });
  control.play();
  const snap = control.tick(0.5);
  approx(snap.position, 1);
  assert.equal(snap.state, 'playing');
});

test('tick is ignored when stopped or paused', () => {
  const control = create();
  control.seek(2);
  assert.equal(control.tick(1).position, 2);
  control.play();
  control.pause();
  assert.equal(control.tick(1).position, 2);
});

test('tick ignores negative, zero, NaN and infinite deltas', () => {
  const control = create();
  control.play();
  control.tick(1);
  for (const bad of [0, -1, NaN, Infinity, -Infinity, undefined, '1']) {
    const snap = control.tick(bad);
    approx(snap.position, 1);
    assert.equal(snap.state, 'playing');
  }
});

test('tick reaching the end clamps to duration and stops', () => {
  const control = create({ duration: 3 });
  control.play();
  control.tick(1);
  const ended = control.tick(5);
  assert.equal(ended.position, 3);
  assert.equal(ended.state, 'stopped');
  assert.equal(ended.atEnd, true);
  assert.equal(ended.isStopped, true);
});

test('tick exactly at the end stops without overshooting', () => {
  const control = create({ duration: 2 });
  control.play();
  const snap = control.tick(2);
  assert.equal(snap.position, 2);
  assert.equal(snap.state, 'stopped');
  assert.equal(snap.atEnd, true);
});

// ---- seek ------------------------------------------------------------------

test('seek clamps negative and beyond-duration times', () => {
  const control = create({ duration: 10 });
  assert.equal(control.seek(-4).position, 0);
  assert.equal(control.seek(50).position, 10);
  assert.equal(control.seek(4.25).position, 4.25);
});

test('seek ignores non-finite input', () => {
  const control = create({ duration: 10 });
  control.seek(4);
  for (const bad of [NaN, Infinity, -Infinity, undefined, null, '3']) {
    assert.equal(control.seek(bad).position, 4);
  }
});

test('seek keeps the current transport state', () => {
  const control = create({ duration: 10 });
  control.play();
  assert.equal(control.seek(5).state, 'playing');
  control.pause();
  assert.equal(control.seek(6).state, 'paused');
});

// ---- frame stepping --------------------------------------------------------

test('stepFrames moves by 1/fps in both directions', () => {
  const control = create({ duration: 10, fps: 25 });
  approx(control.stepFrames(1).position, 1 / 25);
  approx(control.stepFrames(4).position, 5 / 25);
  approx(control.stepFrames(-2).position, 3 / 25);
  assert.equal(control.snapshot().frame, 3);
});

test('stepFrames clamps at timeline boundaries', () => {
  const control = create({ duration: 1, fps: 10 });
  assert.equal(control.stepFrames(-5).position, 0);
  assert.equal(control.stepFrames(100).position, 1);
  assert.equal(control.stepFrames(1).position, 1);
});

test('stepFrames pauses playback and ignores invalid frame counts', () => {
  const control = create({ duration: 10, fps: 10 });
  control.play();
  const paused = control.stepFrames(1);
  assert.equal(paused.state, 'paused');
  approx(paused.position, 0.1);
  for (const bad of [NaN, Infinity, -Infinity, '2']) {
    approx(control.stepFrames(bad).position, 0.1);
  }
});

test('stepFrames from stopped keeps stopped state', () => {
  const control = create({ duration: 10, fps: 10 });
  const snap = control.stepFrames(1);
  assert.equal(snap.state, 'stopped');
  approx(snap.position, 0.1);
});

// ---- loop ------------------------------------------------------------------

test('setLoop normalizes and stores a valid range, clearLoop removes it', () => {
  const control = create({ duration: 10 });
  const snap = control.setLoop(2, 5);
  assert.deepEqual(snap.loop, { start: 2, end: 5 });
  const objectForm = control.setLoop({ start: 3, end: 4 });
  assert.deepEqual(objectForm.loop, { start: 3, end: 4 });
  assert.equal(control.clearLoop().loop, null);
});

test('setLoop rejects reversed, zero-length and non-finite ranges', () => {
  const control = create({ duration: 10 });
  control.setLoop(2, 6);
  for (const [start, end] of [
    [7, 3],
    [4, 4],
    [NaN, 5],
    [1, Infinity],
    [undefined, 5],
  ]) {
    assert.deepEqual(control.setLoop(start, end).loop, { start: 2, end: 6 });
  }
});

test('setLoop clamps to timeline bounds and rejects empty results', () => {
  const control = create({ duration: 10 });
  assert.deepEqual(control.setLoop(-3, 50).loop, { start: 0, end: 10 });
  assert.deepEqual(control.setLoop(8, 50).loop, { start: 8, end: 10 });
  control.clearLoop();
  assert.equal(control.setLoop(10, 20).loop, null);
});

test('tick wraps to loop start when the loop end is reached', () => {
  const control = create({ duration: 10 });
  control.setLoop(2, 4);
  control.seek(3.5);
  control.play();
  const wrapped = control.tick(0.75); // 4.25 -> wrap to 2.25
  approx(wrapped.position, 2.25);
  assert.equal(wrapped.state, 'playing');
  assert.equal(wrapped.isPlaying, true);
});

test('tick wraps with modulo overflow for large deltas', () => {
  const control = create({ duration: 10 });
  control.setLoop(1, 3); // length 2
  control.seek(2);
  control.play();
  const wrapped = control.tick(5); // 7 -> 1 + (7-1)%2 = 1
  approx(wrapped.position, 1);
  assert.equal(wrapped.state, 'playing');
});

test('loop ending exactly at loop end rewinds to loop start', () => {
  const control = create({ duration: 10 });
  control.setLoop(2, 4);
  control.seek(3);
  control.play();
  const snap = control.tick(1);
  approx(snap.position, 2);
  assert.equal(snap.state, 'playing');
});

test('loop covering the timeline end keeps playing past duration', () => {
  const control = create({ duration: 5 });
  control.setLoop(1, 5);
  control.seek(4);
  control.play();
  const snap = control.tick(2); // 6 -> 1 + (6-1)%4 = 2
  approx(snap.position, 2);
  assert.equal(snap.state, 'playing');
});

test('clearing the loop restores normal end-of-timeline stop', () => {
  const control = create({ duration: 5 });
  control.setLoop(1, 3);
  control.seek(2.5);
  control.play();
  control.clearLoop();
  const ended = control.tick(10);
  assert.equal(ended.position, 5);
  assert.equal(ended.state, 'stopped');
});

test('play from stopped at end restarts even when a loop exists', () => {
  const control = create({ duration: 5 });
  control.setLoop(1, 3);
  control.seek(5);
  const snap = control.play();
  assert.equal(snap.state, 'playing');
  assert.equal(snap.position, 1);
  const ticked = control.tick(0.5);
  approx(ticked.position, 1.5);
});

// ---- speed -----------------------------------------------------------------

test('PLAYBACK_SPEEDS covers 0.25x to 4x including 1x', () => {
  assert.equal(PLAYBACK_SPEEDS[0], MIN_SPEED);
  assert.equal(PLAYBACK_SPEEDS.at(-1), MAX_SPEED);
  assert.ok(PLAYBACK_SPEEDS.includes(1));
  assert.ok(isValidSpeed(0.25));
  assert.ok(isValidSpeed(4));
  assert.ok(!isValidSpeed(0.24));
  assert.ok(!isValidSpeed(4.01));
  assert.ok(!isValidSpeed(NaN));
});

test('setSpeed accepts valid speeds and ignores invalid input', () => {
  const control = create({ duration: 10 });
  assert.equal(control.setSpeed(0.5).speed, 0.5);
  assert.equal(control.setSpeed(4).speed, 4);
  assert.equal(control.setSpeed(1.75).speed, 1.75);
  for (const bad of [0, -1, NaN, Infinity, 0.1, 8, '2', undefined]) {
    assert.equal(control.setSpeed(bad).speed, 1.75);
  }
});

test('speed affects tick distance', () => {
  const control = create({ duration: 10, speed: 0.25 });
  control.play();
  approx(control.tick(2).position, 0.5);
  control.setSpeed(4);
  approx(control.tick(0.5).position, 2.5);
});

test('speedUp and speedDown walk through speed steps and clamp at bounds', () => {
  const control = create({ duration: 10 });
  const up = control.speedUp();
  assert.equal(up.speed, 1.25);
  const down = control.speedDown();
  assert.equal(down.speed, 1);
  control.setSpeed(MIN_SPEED);
  assert.equal(control.speedDown().speed, MIN_SPEED);
  control.setSpeed(MAX_SPEED);
  assert.equal(control.speedUp().speed, MAX_SPEED);
});

test('stepSpeed snaps arbitrary in-range speed to the adjacent step', () => {
  const control = create({ duration: 10 });
  control.setSpeed(1.1);
  assert.equal(control.speedUp().speed, 1.25);
  control.setSpeed(1.1);
  assert.equal(control.speedDown().speed, 1);
  control.setSpeed(0.3);
  assert.equal(control.speedDown().speed, 0.25);
  control.setSpeed(3.9);
  assert.equal(control.speedUp().speed, 4);
});

// ---- duration changes ------------------------------------------------------

test('setDuration clamps position and loop, ignoring invalid values', () => {
  const control = create({ duration: 10 });
  control.setLoop(4, 8);
  control.seek(9);
  const shrunk = control.setDuration(6);
  assert.equal(shrunk.duration, 6);
  assert.equal(shrunk.position, 6);
  assert.deepEqual(shrunk.loop, { start: 4, end: 6 });

  const tiny = control.setDuration(2);
  assert.equal(tiny.position, 2);
  assert.equal(tiny.loop, null);

  for (const bad of [-1, NaN, Infinity, '5', undefined]) {
    assert.equal(control.setDuration(bad).duration, 2);
  }
});

// ---- snapshot determinism --------------------------------------------------

test('snapshot is deterministic, deep-cloned and exposes lookup fields', () => {
  const control = create({ duration: 8, fps: 20 });
  control.setLoop(1, 4);
  control.seek(2);
  const first = control.snapshot();
  const second = control.snapshot();
  assert.deepEqual(first, second);
  assert.equal(first.frame, 40);
  assert.equal(first.progress, 0.25);
  assert.equal(first.atEnd, false);
  assert.equal(first.isPlaying, false);

  first.loop.start = 999;
  first.position = 999;
  const third = control.snapshot();
  assert.deepEqual(third.loop, { start: 1, end: 4 });
  assert.equal(third.position, 2);
});

test('snapshot at end reports atEnd and full progress', () => {
  const control = create({ duration: 4 });
  const snap = control.seek(4);
  assert.equal(snap.atEnd, true);
  assert.equal(snap.progress, 1);
  assert.equal(snap.frame, 120);
});

// ---- command dispatcher / pure helpers ------------------------------------

test('execute dispatches transport, seek, step, loop, speed and tick commands', () => {
  const control = create({ duration: 10, fps: 10 });
  assert.equal(control.execute({ type: 'play' }).state, 'playing');
  approx(control.execute({ type: 'tick', deltaSeconds: 1 }).position, 1);
  assert.equal(control.execute({ type: 'pause' }).state, 'paused');
  approx(control.execute({ type: 'seek', time: 2 }).position, 2);
  approx(control.execute({ type: 'stepFrames', frames: 2 }).position, 2.2);
  assert.equal(control.execute({ type: 'setSpeed', speed: 2 }).speed, 2);
  assert.equal(control.execute({ type: 'speedDown' }).speed, 1.5);
  assert.equal(control.execute({ type: 'speedUp' }).speed, 2);
  assert.deepEqual(control.execute({ type: 'setLoop', start: 1, end: 3 }).loop, {
    start: 1,
    end: 3,
  });
  assert.equal(control.execute({ type: 'clearLoop' }).loop, null);
  assert.equal(control.execute({ type: 'stop' }).state, 'stopped');
  assert.equal(control.execute({ type: 'toggle' }).state, 'playing');
});

test('execute ignores unknown or malformed commands', () => {
  const control = create({ duration: 10 });
  control.seek(3);
  const before = control.snapshot();
  assert.deepEqual(control.execute({ type: 'unknown' }), before);
  assert.deepEqual(control.execute({}), before);
  assert.deepEqual(control.execute(null), before);
  assert.deepEqual(control.execute('play'), before);
});

test('executeCommand wrapper drives a control instance', () => {
  const control = create({ duration: 10 });
  const snap = executeCommand(control, { type: 'seek', position: 4 });
  assert.equal(snap.position, 4);
  assert.throws(() => executeCommand(null, { type: 'play' }), TypeError);
});

test('pure helper functions validate ranges and positions', () => {
  assert.deepEqual(normalizeLoop({ start: 2, end: 5 }, 10), { start: 2, end: 5 });
  assert.equal(normalizeLoop({ start: 5, end: 2 }, 10), null);
  assert.equal(normalizeLoop(null, 10), null);
  assert.equal(clampPosition(-2, 10), 0);
  assert.equal(clampPosition(20, 10), 10);
  assert.equal(clampPosition(NaN, 10), 0);
  assert.equal(clampPosition(5, -1), 0);
});
