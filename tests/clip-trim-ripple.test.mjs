import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ClipEditError,
  applyTrimCommand,
  beginTrim,
  cancelTrim,
  commitTrim,
  createTrimSession,
  normalizeTimeline,
  snapToFrame,
  updateTrim,
} from '../src/modules/clip-trim-ripple.mjs';

const FPS = 30;
const f = (frames) => frames / FPS;

function clip(id, startFrames, durationFrames, offsetFrames = 0, sourceFrames = 1200) {
  return {
    id,
    start: f(startFrames),
    duration: f(durationFrames),
    sourceOffset: f(offsetFrames),
    sourceDuration: f(sourceFrames),
  };
}

function timeline(clips, extra = {}) {
  return {
    fps: FPS,
    minClipDuration: f(5),
    clips,
    ...extra,
  };
}

function assertCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof ClipEditError, `expected ClipEditError, got ${error}`);
    assert.equal(error.code, code);
    return true;
  });
}

function assertClose(actual, expected) {
  assert.ok(
    Math.abs(actual - expected) < 1e-9,
    `expected ${actual} to be within 1e-9 of ${expected}`,
  );
}

test('snapToFrame rounds to nearest project frame and validates inputs', () => {
  assert.equal(snapToFrame(0.049, FPS), f(1));
  assert.equal(snapToFrame(0.016, FPS), 0);
  assert.equal(snapToFrame(-0.049, FPS), f(-1));
  assert.equal(snapToFrame(0.1, FPS), f(3));
  assertCode(() => snapToFrame(0.1, 0), 'INVALID_FPS');
  assertCode(() => snapToFrame(Number.NaN, FPS), 'INVALID_NUMBER');
  assertCode(() => snapToFrame(1, Number.NaN), 'INVALID_FPS');
});

test('normalizeTimeline snaps values, sorts clips, and defaults sourceOffset', () => {
  const result = normalizeTimeline({
    fps: FPS,
    minClipDuration: f(5),
    clips: [
      {
        id: 'b',
        start: 0.24,
        duration: 0.3,
        sourceDuration: 2,
      },
      {
        id: 'a',
        start: 0.017,
        duration: 0.2,
        sourceOffset: 0.01,
        sourceDuration: 2,
      },
    ],
  });

  assert.deepEqual(
    result.clips.map((c) => c.id),
    ['a', 'b'],
  );
  assert.equal(result.clips[0].start, f(1));
  assert.equal(result.clips[0].duration, f(6));
  assert.equal(result.clips[0].sourceOffset, 0);
  assert.equal(result.clips[1].start, f(7));
  assert.equal(result.clips[1].duration, f(9));
});

test('normalizeTimeline rejects invalid numbers, reversed source ranges, overlaps, and duplicates', () => {
  assertCode(() => normalizeTimeline({ fps: 0, clips: [] }), 'INVALID_FPS');
  assertCode(() => normalizeTimeline({ fps: FPS, clips: 'nope' }), 'INVALID_TIMELINE');
  assertCode(
    () => normalizeTimeline(timeline([{ ...clip('a', 0, 30), duration: Number.NaN }])),
    'INVALID_CLIP',
  );
  assertCode(
    () => normalizeTimeline(timeline([clip('a', -1, 30)])),
    'INVALID_CLIP',
  );
  assertCode(
    () => normalizeTimeline(timeline([clip('a', 0, 0)])),
    'INVALID_CLIP_DURATION',
  );
  assertCode(
    () => normalizeTimeline(timeline([clip('a', 0, -10)])),
    'INVALID_CLIP_DURATION',
  );
  assertCode(
    () => normalizeTimeline(timeline([clip('a', 0, 30, 80, 100)])),
    'INVALID_SOURCE_RANGE',
  );
  assertCode(
    () => normalizeTimeline(timeline([clip('a', 0, 3)])),
    'CLIP_TOO_SHORT',
  );
  assertCode(
    () => normalizeTimeline(timeline([clip('a', 0, 30), clip('b', 20, 30)])),
    'OVERLAPPING_CLIPS',
  );
  assertCode(
    () => normalizeTimeline(timeline([clip('a', 0, 30), clip('a', 30, 30)])),
    'DUPLICATE_CLIP_ID',
  );
  assertCode(
    () => normalizeTimeline({ fps: FPS, minClipDuration: 0, clips: [] }),
    'INVALID_MIN_CLIP_DURATION',
  );
});

test('plain trim end extends within source tail and reports only the edited clip', () => {
  const input = timeline([
    clip('a', 0, 30, 0, 120),
    clip('b', 90, 30, 0, 120),
  ]);
  const before = structuredClone(input);

  const result = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'end',
    delta: f(10),
  });

  assert.deepEqual(input, before, 'input timeline must not be mutated');
  assert.equal(result.status, 'committed');
  assert.equal(result.timeline.clips[0].duration, f(40));
  assert.equal(result.timeline.clips[0].start, 0);
  assert.equal(result.timeline.clips[0].sourceOffset, 0);
  assert.equal(result.timeline.clips[1].start, f(90));
  assert.equal(result.appliedDelta, f(10));
  assert.equal(result.clamped, false);
  assert.equal(result.changes.length, 1);
  assert.deepEqual(result.changes[0], {
    clipId: 'a',
    start: 0,
    duration: f(40),
    sourceOffset: 0,
    previous: {
      start: 0,
      duration: f(30),
      sourceOffset: 0,
    },
    reason: 'edit',
  });
});

test('plain trim end clamps to source tail headroom', () => {
  const input = timeline([clip('a', 0, 30, 80, 120)]); // 10 frames of tail
  const result = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'end',
    delta: f(25),
  });

  assert.equal(result.timeline.clips[0].duration, f(40));
  assert.equal(result.appliedDelta, f(10));
  assert.equal(result.requestedDelta, f(25));
  assert.equal(result.clamped, true);
});

test('plain trim end clamps to the next clip and to minimum length', () => {
  const input = timeline([
    clip('a', 0, 30, 0, 300),
    clip('b', 40, 30, 0, 300),
  ]);
  const grow = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'end',
    delta: f(20),
  });
  assert.equal(grow.timeline.clips[0].duration, f(40));
  assert.equal(grow.appliedDelta, f(10));
  assert.equal(grow.clamped, true);
  assert.equal(grow.changes.length, 1, 'next clip must not change for plain trim');

  const shrink = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'end',
    delta: f(-100),
  });
  assert.equal(shrink.timeline.clips[0].duration, f(5));
  assert.equal(shrink.appliedDelta, f(-25));
  assert.equal(shrink.clamped, true);
});

test('plain trim start moves start, duration, and source offset while keeping end fixed', () => {
  const input = timeline([
    clip('a', 0, 30, 0, 300),
    clip('b', 40, 30, 20, 300),
  ]);
  const trimRight = applyTrimCommand(input, {
    clipId: 'b',
    edge: 'start',
    delta: f(10),
  });

  assert.equal(trimRight.timeline.clips[1].start, f(50));
  assert.equal(trimRight.timeline.clips[1].duration, f(20));
  assert.equal(trimRight.timeline.clips[1].sourceOffset, f(30));
  assertClose(
    trimRight.timeline.clips[1].start + trimRight.timeline.clips[1].duration,
    f(70),
  );
  assert.equal(trimRight.timeline.clips[0].duration, f(30));

  const trimLeft = applyTrimCommand(input, {
    clipId: 'b',
    edge: 'start',
    delta: f(-10),
  });
  assert.equal(trimLeft.timeline.clips[1].start, f(30));
  assert.equal(trimLeft.timeline.clips[1].duration, f(40));
  assert.equal(trimLeft.timeline.clips[1].sourceOffset, f(10));
  assertClose(
    trimLeft.timeline.clips[1].start + trimLeft.timeline.clips[1].duration,
    f(70),
  );
});

test('plain trim start clamps to timeline zero, source headroom, previous clip, and minimum length', () => {
  const atZero = applyTrimCommand(
    timeline([clip('a', 10, 30, 20, 200)]),
    { clipId: 'a', edge: 'start', delta: f(-100) },
  );
  assert.equal(atZero.timeline.clips[0].start, 0);
  assert.equal(atZero.timeline.clips[0].duration, f(40));
  assert.equal(atZero.timeline.clips[0].sourceOffset, f(10));
  assert.equal(atZero.appliedDelta, f(-10));
  assert.equal(atZero.clamped, true);

  const sourceHead = applyTrimCommand(
    timeline([clip('a', 50, 30, 5, 200)]),
    { clipId: 'a', edge: 'start', delta: f(-100) },
  );
  assert.equal(sourceHead.timeline.clips[0].start, f(45));
  assert.equal(sourceHead.timeline.clips[0].duration, f(35));
  assert.equal(sourceHead.timeline.clips[0].sourceOffset, 0);
  assert.equal(sourceHead.appliedDelta, f(-5));

  const prevClip = applyTrimCommand(
    timeline([clip('p', 0, 20, 0, 200), clip('a', 30, 30, 40, 200)]),
    { clipId: 'a', edge: 'start', delta: f(-100) },
  );
  assert.equal(prevClip.timeline.clips[1].start, f(20));
  assert.equal(prevClip.timeline.clips[1].duration, f(40));
  assert.equal(prevClip.timeline.clips[1].sourceOffset, f(30));
  assert.equal(prevClip.appliedDelta, f(-10));

  const shrink = applyTrimCommand(
    timeline([clip('a', 0, 30, 0, 200)]),
    { clipId: 'a', edge: 'start', delta: f(100) },
  );
  assert.equal(shrink.timeline.clips[0].start, f(25));
  assert.equal(shrink.timeline.clips[0].duration, f(5));
  assert.equal(shrink.timeline.clips[0].sourceOffset, f(25));
  assert.equal(shrink.appliedDelta, f(25));
  assert.equal(shrink.clamped, true);
});

test('ripple trim end shifts all following clips by the duration change', () => {
  const input = timeline([
    clip('a', 0, 30, 0, 120),
    clip('b', 60, 30, 0, 120),
    clip('c', 120, 30, 0, 120),
  ]);

  const grow = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'end',
    mode: 'ripple',
    delta: f(10),
  });
  assert.deepEqual(
    grow.timeline.clips.map((c) => [c.id, c.start, c.duration]),
    [
      ['a', 0, f(40)],
      ['b', f(70), f(30)],
      ['c', f(130), f(30)],
    ],
  );
  assert.deepEqual(
    grow.changes.map((c) => [c.clipId, c.reason]),
    [
      ['a', 'edit'],
      ['b', 'ripple-shift'],
      ['c', 'ripple-shift'],
    ],
  );
  // Existing 30-frame gap is preserved.
  assertClose(
    grow.timeline.clips[1].start -
      (grow.timeline.clips[0].start + grow.timeline.clips[0].duration),
    f(30),
  );

  const shrink = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'end',
    mode: 'ripple',
    delta: f(-10),
  });
  assert.deepEqual(
    shrink.timeline.clips.map((c) => c.start),
    [0, f(50), f(110)],
  );
  assert.equal(shrink.timeline.clips[0].duration, f(20));
});

test('ripple trim end clamps to source tail and minimum length', () => {
  const input = timeline([clip('a', 0, 30, 80, 120), clip('b', 30, 30, 0, 120)]);
  const grow = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'end',
    mode: 'ripple',
    delta: f(50),
  });
  assert.equal(grow.timeline.clips[0].duration, f(40));
  assert.equal(grow.timeline.clips[1].start, f(40));
  assert.equal(grow.appliedDelta, f(10));
  assert.equal(grow.clamped, true);

  const shrink = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'end',
    mode: 'ripple',
    delta: f(-50),
  });
  assert.equal(shrink.timeline.clips[0].duration, f(5));
  assert.equal(shrink.timeline.clips[1].start, f(5));
  assert.equal(shrink.appliedDelta, f(-25));
});

test('ripple trim start moves source in-point and ripples following clips by the negative delta', () => {
  const input = timeline([
    clip('a', 10, 30, 20, 200),
    clip('b', 60, 30, 0, 200),
    clip('c', 120, 30, 0, 200),
  ]);

  const trimIn = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'start',
    mode: 'ripple',
    delta: f(10),
  });
  assert.equal(trimIn.timeline.clips[0].start, f(10), 'ripple start keeps timeline start');
  assert.equal(trimIn.timeline.clips[0].duration, f(20));
  assert.equal(trimIn.timeline.clips[0].sourceOffset, f(30));
  assertClose(
    trimIn.timeline.clips[0].sourceOffset + trimIn.timeline.clips[0].duration,
    f(50),
  );
  assert.equal(trimIn.timeline.clips[1].start, f(50));
  assert.equal(trimIn.timeline.clips[2].start, f(110));
  assert.equal(trimIn.appliedDelta, f(10));

  const extendHead = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'start',
    mode: 'ripple',
    delta: f(-10),
  });
  assert.equal(extendHead.timeline.clips[0].start, f(10));
  assert.equal(extendHead.timeline.clips[0].duration, f(40));
  assert.equal(extendHead.timeline.clips[0].sourceOffset, f(10));
  assert.equal(extendHead.timeline.clips[1].start, f(70));
  assert.equal(extendHead.timeline.clips[2].start, f(130));
});

test('ripple trim start clamps to source headroom and minimum length', () => {
  const input = timeline([clip('a', 10, 30, 20, 200), clip('b', 60, 30, 0, 200)]);

  const extend = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'start',
    mode: 'ripple',
    delta: f(-100),
  });
  assert.equal(extend.timeline.clips[0].sourceOffset, 0);
  assert.equal(extend.timeline.clips[0].duration, f(50));
  assert.equal(extend.timeline.clips[1].start, f(80));
  assert.equal(extend.appliedDelta, f(-20));
  assert.equal(extend.clamped, true);

  const shrink = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'start',
    mode: 'ripple',
    delta: f(100),
  });
  assert.equal(shrink.timeline.clips[0].duration, f(5));
  assert.equal(shrink.timeline.clips[0].sourceOffset, f(45));
  assert.equal(shrink.timeline.clips[1].start, f(35));
  assert.equal(shrink.appliedDelta, f(25));
  assert.equal(shrink.clamped, true);
});

test('roll edit moves the shared boundary and preserves combined length and right clip end', () => {
  const input = timeline([
    clip('a', 0, 30, 0, 100),
    clip('b', 30, 30, 10, 100),
  ]);

  const right = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'end',
    mode: 'roll',
    delta: f(10),
  });
  const [a1, b1] = right.timeline.clips;
  assert.equal(a1.start, 0);
  assert.equal(a1.duration, f(40));
  assert.equal(a1.sourceOffset, 0);
  assert.equal(b1.start, f(40));
  assert.equal(b1.duration, f(20));
  assert.equal(b1.sourceOffset, f(20));
  assert.equal(b1.start + b1.duration, f(60), 'right clip end preserved');
  assert.equal(a1.duration + b1.duration, f(60), 'combined duration preserved');
  assert.deepEqual(
    right.changes.map((c) => [c.clipId, c.reason]),
    [
      ['a', 'roll'],
      ['b', 'roll'],
    ],
  );

  const left = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'end',
    mode: 'roll',
    delta: f(-10),
  });
  const [a2, b2] = left.timeline.clips;
  assert.equal(a2.duration, f(20));
  assert.equal(b2.start, f(20));
  assert.equal(b2.duration, f(40));
  assert.equal(b2.sourceOffset, 0);
  assert.equal(b2.start + b2.duration, f(60));
});

test('roll edit with edge "start" targets the same boundary as previous clip edge "end"', () => {
  const input = timeline([
    clip('a', 0, 30, 0, 100),
    clip('b', 30, 30, 10, 100),
  ]);
  const fromEnd = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'end',
    mode: 'roll',
    delta: f(8),
  });
  const fromStart = applyTrimCommand(input, {
    clipId: 'b',
    edge: 'start',
    mode: 'roll',
    delta: f(8),
  });
  assert.deepEqual(fromStart.timeline, fromEnd.timeline);
  assert.deepEqual(fromStart.changes, fromEnd.changes);
});

test('roll edit clamps to both clips source ranges and minimum lengths', () => {
  const tailLimited = timeline([
    clip('a', 0, 30, 70, 100), // tail 0
    clip('b', 30, 30, 10, 100),
  ]);
  const grow = applyTrimCommand(tailLimited, {
    clipId: 'a',
    edge: 'end',
    mode: 'roll',
    delta: f(20),
  });
  assert.equal(grow.appliedDelta, 0);
  assert.equal(grow.clamped, true);
  assert.deepEqual(grow.changes, []);

  const bMinLimited = timeline([
    clip('a', 0, 30, 0, 200),
    clip('b', 30, 7, 10, 100), // min is 5 frames, so only 2 frames can move
  ]);
  const shrinkB = applyTrimCommand(bMinLimited, {
    clipId: 'a',
    edge: 'end',
    mode: 'roll',
    delta: f(20),
  });
  assert.equal(shrinkB.timeline.clips[0].duration, f(32));
  assert.equal(shrinkB.timeline.clips[1].duration, f(5));
  assert.equal(shrinkB.appliedDelta, f(2));
  assert.equal(shrinkB.clamped, true);

  const bHeadLimited = timeline([
    clip('a', 0, 30, 0, 200),
    clip('b', 30, 30, 6, 200), // only 6 frames of headroom for negative roll
  ]);
  const growB = applyTrimCommand(bHeadLimited, {
    clipId: 'a',
    edge: 'end',
    mode: 'roll',
    delta: f(-50),
  });
  assert.equal(growB.timeline.clips[0].duration, f(24));
  assert.equal(growB.timeline.clips[1].start, f(24));
  assert.equal(growB.timeline.clips[1].duration, f(36));
  assert.equal(growB.timeline.clips[1].sourceOffset, 0);
  assert.equal(growB.appliedDelta, f(-6));
});

test('roll edit requires an adjacent clip on the requested edge', () => {
  const input = timeline([
    clip('a', 0, 30, 0, 200),
    clip('b', 40, 30, 0, 200),
  ]);
  assertCode(
    () =>
      applyTrimCommand(input, {
        clipId: 'a',
        edge: 'start',
        mode: 'roll',
        delta: f(5),
      }),
    'NO_ADJACENT_CLIP',
  );
  assertCode(
    () =>
      applyTrimCommand(input, {
        clipId: 'a',
        edge: 'end',
        mode: 'roll',
        delta: f(5),
      }),
    'NOT_ADJACENT',
  );
  assertCode(
    () =>
      applyTrimCommand(input, {
        clipId: 'b',
        edge: 'end',
        mode: 'roll',
        delta: f(5),
      }),
    'NO_ADJACENT_CLIP',
  );
});

test('delta is snapped to frame grid and appliedDelta reports the snapped value', () => {
  const input = timeline([clip('a', 0, 30, 0, 300)]);
  const result = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'end',
    delta: 0.051, // 1.53 frames -> 2 frames
  });
  assert.equal(result.timeline.clips[0].duration, f(32));
  assert.equal(result.appliedDelta, f(2));
  assert.equal(result.requestedDelta, f(2));

  const downward = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'end',
    delta: 0.049, // 1.47 frames -> 1 frame
  });
  assert.equal(downward.timeline.clips[0].duration, f(31));
  assert.equal(downward.appliedDelta, f(1));
});

test('non-30fps projects snap and constrain in their own frame grid', () => {
  const fps24 = 24;
  const input = {
    fps: fps24,
    minClipDuration: 2 / fps24,
    clips: [
      {
        id: 'a',
        start: 0,
        duration: 24 / fps24,
        sourceOffset: 0,
        sourceDuration: 48 / fps24,
      },
    ],
  };
  const result = applyTrimCommand(input, {
    clipId: 'a',
    edge: 'end',
    delta: 1.2 / fps24,
  });
  assert.equal(result.timeline.clips[0].duration, 25 / fps24);
  assert.equal(result.appliedDelta, 1 / fps24);
  assert.equal(result.clamped, false);
});

test('trim session transitions idle -> trimming -> committed without mutating the input', () => {
  const input = timeline([
    clip('a', 0, 30, 0, 300),
    clip('b', 30, 30, 0, 300),
  ]);
  const snapshot = structuredClone(input);

  let session = createTrimSession(input);
  assert.equal(session.status, 'idle');
  assert.deepEqual(session.changes, []);

  session = beginTrim(session, {
    clipId: 'a',
    edge: 'end',
    mode: 'ripple',
    delta: f(10),
  });
  assert.equal(session.status, 'trimming');
  assert.equal(session.timeline.clips[0].duration, f(40));
  assert.equal(session.timeline.clips[1].start, f(40));

  session = updateTrim(session, { delta: f(20) });
  assert.equal(session.timeline.clips[0].duration, f(50));
  assert.equal(session.timeline.clips[1].start, f(50));

  const committed = commitTrim(session);
  assert.equal(committed.status, 'committed');
  assert.equal(committed.timeline.clips[0].duration, f(50));
  assert.equal(committed.changes.length, 2);
  assert.deepEqual(input, snapshot);
  assert.deepEqual(committed.originalTimeline, normalizeTimeline(input));

  assertCode(() => beginTrim(committed, { clipId: 'a', edge: 'end' }), 'INVALID_STATE');
  assertCode(() => updateTrim(committed, 1), 'INVALID_STATE');
  assertCode(() => cancelTrim(committed), 'INVALID_STATE');
});

test('updating a trim session recomputes from the original snapshot without drift', () => {
  const input = timeline([clip('a', 0, 30, 0, 300)]);
  let session = createTrimSession(input);
  session = beginTrim(session, {
    clipId: 'a',
    edge: 'end',
    delta: f(10),
  });
  session = updateTrim(session, f(20));
  session = updateTrim(session, f(20)); // same absolute delta again
  assert.equal(session.timeline.clips[0].duration, f(50));
  session = updateTrim(session, f(5));
  assert.equal(session.timeline.clips[0].duration, f(35));
  assert.equal(session.requestedDelta, f(5));
});

test('cancel restores the original timeline and clears changes', () => {
  const input = timeline([
    clip('a', 0, 30, 0, 300),
    clip('b', 30, 30, 0, 300),
  ]);
  let session = createTrimSession(input);
  session = beginTrim(session, {
    clipId: 'a',
    edge: 'end',
    mode: 'ripple',
    delta: f(15),
  });
  session = updateTrim(session, f(-15));
  assert.equal(session.timeline.clips[0].duration, f(15));
  assert.notEqual(session.changes.length, 0);

  const cancelled = cancelTrim(session);
  assert.equal(cancelled.status, 'cancelled');
  assert.deepEqual(cancelled.timeline, normalizeTimeline(input));
  assert.deepEqual(cancelled.changes, []);
  assert.equal(cancelled.appliedDelta, 0);
  assert.equal(cancelled.requestedDelta, 0);
  assert.equal(cancelled.clamped, false);

  assertCode(() => cancelTrim(cancelled), 'INVALID_STATE');
  assertCode(() => commitTrim(cancelled), 'INVALID_STATE');
  assertCode(() => beginTrim(cancelled, { clipId: 'a', edge: 'end' }), 'INVALID_STATE');
});

test('invalid state and delta inputs are rejected', () => {
  const input = timeline([clip('a', 0, 30, 0, 300)]);
  const session = createTrimSession(input);
  assertCode(() => updateTrim(session, f(5)), 'INVALID_STATE');
  assertCode(() => commitTrim(session), 'INVALID_STATE');
  assertCode(() => cancelTrim(session), 'INVALID_STATE');

  const trimming = beginTrim(session, { clipId: 'a', edge: 'end', delta: f(5) });
  assertCode(() => updateTrim(trimming, Number.NaN), 'INVALID_DELTA');
  assertCode(() => updateTrim(trimming, Number.POSITIVE_INFINITY), 'INVALID_DELTA');
  assertCode(() => updateTrim(trimming, null), 'INVALID_DELTA');
});

test('invalid edit commands are rejected with specific error codes', () => {
  const input = timeline([clip('a', 0, 30, 0, 300)]);
  assertCode(() => applyTrimCommand(input, null), 'INVALID_COMMAND');
  assertCode(
    () => applyTrimCommand(input, { clipId: 'missing', edge: 'end' }),
    'CLIP_NOT_FOUND',
  );
  assertCode(
    () => applyTrimCommand(input, { clipId: 'a', edge: 'middle' }),
    'INVALID_EDGE',
  );
  assertCode(
    () => applyTrimCommand(input, { clipId: 'a', edge: 'end', mode: 'stretch' }),
    'INVALID_MODE',
  );
  assertCode(
    () => applyTrimCommand(input, { clipId: 'a', edge: 'end', delta: Number.NaN }),
    'INVALID_DELTA',
  );
  assertCode(
    () =>
      applyTrimCommand(input, {
        clipId: 'a',
        edge: 'end',
        delta: Number.POSITIVE_INFINITY,
      }),
    'INVALID_DELTA',
  );
});

test('identical commands produce deterministic, deep-equal results', () => {
  const input = timeline([
    clip('a', 0, 30, 10, 300),
    clip('b', 40, 30, 5, 300),
    clip('c', 90, 30, 0, 300),
  ]);
  const command = {
    clipId: 'a',
    edge: 'end',
    mode: 'ripple',
    delta: f(7),
  };
  const first = applyTrimCommand(input, command);
  const second = applyTrimCommand(input, command);
  assert.deepEqual(first, second);
});

test('ripple edits work across clips with gaps and preserve relative spacing', () => {
  const input = timeline([
    clip('a', 0, 20, 0, 200),
    clip('b', 50, 20, 0, 200),
    clip('c', 100, 20, 0, 200),
  ]);
  const result = applyTrimCommand(input, {
    clipId: 'b',
    edge: 'end',
    mode: 'ripple',
    delta: f(12),
  });
  assert.deepEqual(
    result.timeline.clips.map((c) => [c.start, c.duration]),
    [
      [0, f(20)],
      [f(50), f(32)],
      [f(112), f(20)],
    ],
  );
  assert.equal(result.changes.length, 2);
  assert.equal(result.changes[1].clipId, 'c');
  assert.equal(result.changes[1].reason, 'ripple-shift');
});
