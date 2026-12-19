import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TRANSITION_KINDS,
  DIRECTIONS,
  ALIGNMENTS,
  EASINGS,
  EASING_BEZIERS,
  XFADE_TRANSITION_NAMES,
  defaultAlignmentForKind,
  framesToSeconds,
  validateTransition,
  transitionConsumption,
  maxHandleFrames,
  fitTransitionToHandles,
  boundaryOverlapInterval,
  intersectIntervals,
  buildRenderFilterPlan,
  planTransition,
} from '../src/modules/transition-plan.mjs';

// ---------------------------------------------------------------------------
// validateTransition
// ---------------------------------------------------------------------------

test('validateTransition: canonical kinds and crossfade alias', () => {
  for (const kind of TRANSITION_KINDS) {
    const input = {
      kind,
      durationFrames: 12,
      direction: kind === 'wipe' || kind === 'slide' ? 'left' : undefined,
    };
    const result = validateTransition(input);
    assert.equal(result.kind, kind);
    assert.equal(result.durationFrames, 12);
    assert.equal(result.easing, 'linear');
  }
  assert.equal(validateTransition({ kind: 'crossfade', durationFrames: 10 }).kind, 'dissolve');
  assert.equal(validateTransition({ kind: 'fade-in', durationFrames: 10 }).kind, 'fade_in');
  assert.equal(validateTransition({ kind: 'fadeout', durationFrames: 10 }).kind, 'fade_out');
});

test('validateTransition: default directions and normalization', () => {
  assert.equal(validateTransition({ kind: 'dissolve', durationFrames: 1 }).direction, 'none');
  assert.equal(validateTransition({ kind: 'fade_in', durationFrames: 1 }).direction, 'none');
  assert.equal(validateTransition({ kind: 'wipe', durationFrames: 1 }).direction, 'right');
  assert.equal(validateTransition({ kind: 'slide', durationFrames: 1 }).direction, 'right');
  // 비방향성 전환에 유효한 방향을 줘도 none으로 정규화
  assert.equal(
    validateTransition({ kind: 'dissolve', durationFrames: 1, direction: 'up' }).direction,
    'none',
  );
  assert.equal(
    validateTransition({ kind: 'wipe', durationFrames: 1, direction: ' DOWN ' }).direction,
    'down',
  );
});

test('validateTransition: frames alias and easing', () => {
  const viaAlias = validateTransition({ kind: 'dissolve', frames: 7, easing: 'EASE_IN_OUT' });
  assert.equal(viaAlias.durationFrames, 7);
  assert.equal(viaAlias.easing, 'ease_in_out');
  for (const easing of EASINGS) {
    assert.equal(validateTransition({ kind: 'dissolve', durationFrames: 3, easing }).easing, easing);
  }
});

test('validateTransition: input is not mutated and output is frozen', () => {
  const input = { kind: 'wipe', durationFrames: 9, direction: 'left', easing: 'ease_out' };
  const snapshot = { ...input };
  const result = validateTransition(input);
  assert.deepEqual(input, snapshot);
  assert.ok(Object.isFrozen(result));
});

test('validateTransition: invalid object / kind / duration', () => {
  for (const bad of [undefined, null, [], 'dissolve', 1, true]) {
    assert.throws(() => validateTransition(bad), TypeError);
  }
  for (const badKind of ['', '  ', 'spin', 123, null]) {
    assert.throws(() => validateTransition({ kind: badKind, durationFrames: 5 }), (err) => {
      return err instanceof TypeError || err instanceof RangeError;
    });
  }
  for (const badFrames of [0, -1, 1.5, NaN, Infinity, '10', true, undefined]) {
    assert.throws(() => validateTransition({ kind: 'dissolve', durationFrames: badFrames }), (err) => {
      return err instanceof TypeError || err instanceof RangeError;
    });
  }
  // 경계값: 최소 1프레임 통과
  assert.equal(validateTransition({ kind: 'dissolve', durationFrames: 1 }).durationFrames, 1);
});

test('validateTransition: invalid direction and easing', () => {
  assert.throws(
    () => validateTransition({ kind: 'wipe', durationFrames: 5, direction: 'diagonal' }),
    RangeError,
  );
  assert.throws(
    () => validateTransition({ kind: 'wipe', durationFrames: 5, direction: 'none' }),
    RangeError,
  );
  assert.throws(
    () => validateTransition({ kind: 'dissolve', durationFrames: 5, direction: 'sideways' }),
    RangeError,
  );
  assert.throws(
    () => validateTransition({ kind: 'wipe', durationFrames: 5, direction: 3 }),
    TypeError,
  );
  assert.throws(
    () => validateTransition({ kind: 'dissolve', durationFrames: 5, easing: 'bounce' }),
    RangeError,
  );
  assert.throws(
    () => validateTransition({ kind: 'dissolve', durationFrames: 5, easing: 1 }),
    TypeError,
  );
});

// ---------------------------------------------------------------------------
// transitionConsumption
// ---------------------------------------------------------------------------

test('transitionConsumption: center even and odd frames', () => {
  assert.deepEqual(transitionConsumption(24, 'center'), { leftFrames: 12, rightFrames: 12 });
  assert.deepEqual(transitionConsumption(15, 'center'), { leftFrames: 7, rightFrames: 8 });
  assert.deepEqual(transitionConsumption(1, 'center'), { leftFrames: 0, rightFrames: 1 });
  assert.deepEqual(transitionConsumption(2, 'center'), { leftFrames: 1, rightFrames: 1 });
  assert.deepEqual(transitionConsumption(0, 'center'), { leftFrames: 0, rightFrames: 0 });
});

test('transitionConsumption: start and end alignments', () => {
  assert.deepEqual(transitionConsumption(10, 'start'), { leftFrames: 0, rightFrames: 10 });
  assert.deepEqual(transitionConsumption(10, 'end'), { leftFrames: 10, rightFrames: 0 });
  assert.deepEqual(transitionConsumption(0, 'start'), { leftFrames: 0, rightFrames: 0 });
});

test('transitionConsumption: invalid frames / alignment', () => {
  assert.throws(() => transitionConsumption(-1, 'center'), RangeError);
  assert.throws(() => transitionConsumption(1.5, 'center'), TypeError);
  assert.throws(() => transitionConsumption(10, 'middle'), RangeError);
  assert.throws(() => transitionConsumption('10', 'center'), TypeError);
});

// ---------------------------------------------------------------------------
// maxHandleFrames
// ---------------------------------------------------------------------------

test('maxHandleFrames: center capacity with asymmetric handles', () => {
  assert.equal(maxHandleFrames({ alignment: 'center', leftHandleFrames: 3, rightHandleFrames: 5 }), 7);
  assert.equal(maxHandleFrames({ alignment: 'center', leftHandleFrames: 5, rightHandleFrames: 2 }), 4);
  assert.equal(maxHandleFrames({ alignment: 'center', leftHandleFrames: 0, rightHandleFrames: 0 }), 0);
  assert.equal(maxHandleFrames({ alignment: 'center', leftHandleFrames: 0, rightHandleFrames: 1 }), 1);
  assert.equal(maxHandleFrames({ alignment: 'center', leftHandleFrames: 1, rightHandleFrames: 0 }), 0);
});

test('maxHandleFrames: start/end capacity and clip caps', () => {
  assert.equal(maxHandleFrames({ alignment: 'start', leftHandleFrames: 4, rightHandleFrames: 9 }), 9);
  assert.equal(maxHandleFrames({ alignment: 'end', leftHandleFrames: 9, rightHandleFrames: 6 }), 9);
  assert.equal(
    maxHandleFrames({ alignment: 'center', leftHandleFrames: 10, rightHandleFrames: 10, leftClipFrames: 2, rightClipFrames: 10 }),
    5,
  );
  assert.equal(
    maxHandleFrames({ alignment: 'start', rightHandleFrames: 10, rightClipFrames: 3 }),
    3,
  );
  assert.equal(
    maxHandleFrames({ alignment: 'end', leftHandleFrames: 10, leftClipFrames: 3 }),
    3,
  );
  assert.equal(maxHandleFrames({ alignment: 'center' }), Infinity);
});

test('maxHandleFrames: fade kinds ignore handles and cap by clip', () => {
  assert.equal(
    maxHandleFrames({ kind: 'fade_in', alignment: 'start', leftHandleFrames: 0, rightClipFrames: 12 }),
    12,
  );
  assert.equal(
    maxHandleFrames({ kind: 'fade_out', alignment: 'end', rightHandleFrames: 0, leftClipFrames: 12 }),
    12,
  );
});

test('maxHandleFrames: invalid options', () => {
  assert.throws(() => maxHandleFrames(null), TypeError);
  assert.throws(() => maxHandleFrames({ alignment: 'x' }), RangeError);
  assert.throws(() => maxHandleFrames({ leftHandleFrames: -1 }), RangeError);
  assert.throws(() => maxHandleFrames({ rightHandleFrames: 1.2 }), TypeError);
});

// ---------------------------------------------------------------------------
// fitTransitionToHandles
// ---------------------------------------------------------------------------

test('fitTransitionToHandles: enough handles keeps requested length', () => {
  const result = fitTransitionToHandles(
    { kind: 'dissolve', durationFrames: 20 },
    { alignment: 'center', leftHandleFrames: 12, rightHandleFrames: 12 },
  );
  assert.equal(result.durationFrames, 20);
  assert.equal(result.shrunk, false);
  assert.equal(result.feasible, true);
  assert.equal(result.reason, 'ok');
  assert.deepEqual(result.consumption, { leftFrames: 10, rightFrames: 10 });
  assert.ok(Object.isFrozen(result));
});

test('fitTransitionToHandles: center handle shortage shrinks to capacity', () => {
  const result = fitTransitionToHandles(
    { kind: 'dissolve', durationFrames: 30 },
    { alignment: 'center', leftHandleFrames: 4, rightHandleFrames: 4 },
  );
  // min(2*4+1=9, 2*4=8) = 8
  assert.equal(result.durationFrames, 8);
  assert.equal(result.shrunk, true);
  assert.equal(result.feasible, true);
  assert.equal(result.reason, 'shrunk_for_handles');
  assert.equal(result.capacityFrames, 8);
  assert.equal(result.limitedBy, 'handles');
  assert.deepEqual(result.consumption, { leftFrames: 4, rightFrames: 4 });
  assert.equal(result.transition.durationFrames, 8);
});

test('fitTransitionToHandles: asymmetric odd capacity', () => {
  const result = fitTransitionToHandles(
    { kind: 'wipe', durationFrames: 30, direction: 'left' },
    { alignment: 'center', leftHandleFrames: 2, rightHandleFrames: 10 },
  );
  // min(2*2+1=5, 2*10=20) = 5 -> 2 / 3
  assert.equal(result.durationFrames, 5);
  assert.deepEqual(result.consumption, { leftFrames: 2, rightFrames: 3 });
});

test('fitTransitionToHandles: start and end alignment shortage', () => {
  const start = fitTransitionToHandles(
    { kind: 'slide', durationFrames: 20, direction: 'up' },
    { alignment: 'start', leftHandleFrames: 100, rightHandleFrames: 7 },
  );
  assert.equal(start.durationFrames, 7);
  assert.deepEqual(start.consumption, { leftFrames: 0, rightFrames: 7 });
  assert.equal(start.reason, 'shrunk_for_handles');

  const end = fitTransitionToHandles(
    { kind: 'slide', durationFrames: 20, direction: 'up' },
    { alignment: 'end', leftHandleFrames: 6, rightHandleFrames: 100 },
  );
  assert.equal(end.durationFrames, 6);
  assert.deepEqual(end.consumption, { leftFrames: 6, rightFrames: 0 });
});

test('fitTransitionToHandles: clip length limits and reason', () => {
  const result = fitTransitionToHandles(
    { kind: 'dissolve', durationFrames: 40 },
    { alignment: 'center', leftHandleFrames: 100, rightHandleFrames: 100, leftClipFrames: 5, rightClipFrames: 100 },
  );
  // clip cap min(2*5+1=11, 200)=11
  assert.equal(result.durationFrames, 11);
  assert.equal(result.reason, 'shrunk_for_clip');
  assert.equal(result.limitedBy, 'clip');
});

test('fitTransitionToHandles: zero capacity and below minFrames', () => {
  const zero = fitTransitionToHandles(
    { kind: 'dissolve', durationFrames: 10 },
    { alignment: 'center', leftHandleFrames: 0, rightHandleFrames: 0 },
  );
  assert.equal(zero.durationFrames, 0);
  assert.equal(zero.feasible, false);
  assert.equal(zero.shrunk, true);
  assert.equal(zero.reason, 'no_capacity');
  assert.deepEqual(zero.consumption, { leftFrames: 0, rightFrames: 0 });

  const below = fitTransitionToHandles(
    { kind: 'dissolve', durationFrames: 10 },
    { alignment: 'start', rightHandleFrames: 2, minFrames: 3 },
  );
  assert.equal(below.durationFrames, 0);
  assert.equal(below.feasible, false);
  assert.equal(below.reason, 'below_min_frames');
  assert.equal(below.capacityFrames, 2);
});

test('fitTransitionToHandles: fade kinds cap by clip duration only', () => {
  const fadeIn = fitTransitionToHandles(
    { kind: 'fade_in', durationFrames: 30 },
    { leftHandleFrames: 0, rightHandleFrames: 0, clipDurationFrames: 18 },
  );
  assert.equal(fadeIn.alignment, 'start');
  assert.equal(fadeIn.durationFrames, 18);
  assert.equal(fadeIn.reason, 'shrunk_for_clip');

  const fadeOut = fitTransitionToHandles(
    { kind: 'fade_out', durationFrames: 12 },
    { leftHandleFrames: 0, rightHandleFrames: 0, clipDurationFrames: 20 },
  );
  assert.equal(fadeOut.alignment, 'end');
  assert.equal(fadeOut.durationFrames, 12);
  assert.equal(fadeOut.shrunk, false);
});

test('fitTransitionToHandles: invalid input/options', () => {
  assert.throws(() => fitTransitionToHandles({ kind: 'bad', durationFrames: 5 }), RangeError);
  assert.throws(
    () => fitTransitionToHandles({ kind: 'dissolve', durationFrames: 5 }, null),
    TypeError,
  );
  assert.throws(
    () => fitTransitionToHandles({ kind: 'dissolve', durationFrames: 5 }, { leftHandleFrames: -2 }),
    RangeError,
  );
  assert.throws(
    () => fitTransitionToHandles({ kind: 'dissolve', durationFrames: 5 }, { minFrames: 0 }),
    RangeError,
  );
});

// ---------------------------------------------------------------------------
// boundaryOverlapInterval / intersectIntervals
// ---------------------------------------------------------------------------

test('boundaryOverlapInterval: center even and odd', () => {
  const even = boundaryOverlapInterval({ boundaryFrame: 100, durationFrames: 20, alignment: 'center' });
  assert.equal(even.startFrame, 90);
  assert.equal(even.endFrame, 110);
  assert.equal(even.leftOverlapFrames, 10);
  assert.equal(even.rightOverlapFrames, 10);
  assert.equal(even.endFrame - even.startFrame, 20);

  const odd = boundaryOverlapInterval({ boundaryFrame: 100, durationFrames: 15, alignment: 'center' });
  assert.equal(odd.startFrame, 93);
  assert.equal(odd.endFrame, 108);
  assert.equal(odd.leftOverlapFrames, 7);
  assert.equal(odd.rightOverlapFrames, 8);
});

test('boundaryOverlapInterval: start and end', () => {
  const start = boundaryOverlapInterval({ boundaryFrame: 100, durationFrames: 10, alignment: 'start' });
  assert.equal(start.startFrame, 100);
  assert.equal(start.endFrame, 110);
  assert.equal(start.leftFrames, 0);
  assert.equal(start.rightFrames, 10);

  const end = boundaryOverlapInterval({ boundaryFrame: 100, durationFrames: 10, alignment: 'end' });
  assert.equal(end.startFrame, 90);
  assert.equal(end.endFrame, 100);
  assert.equal(end.leftFrames, 10);
  assert.equal(end.rightFrames, 0);
});

test('boundaryOverlapInterval: boundary edges and invalid input', () => {
  const atZero = boundaryOverlapInterval({ boundaryFrame: 0, durationFrames: 10, alignment: 'center' });
  assert.equal(atZero.startFrame, -5);
  assert.equal(atZero.endFrame, 5);

  const one = boundaryOverlapInterval({ boundaryFrame: 0, durationFrames: 1, alignment: 'center' });
  assert.equal(one.startFrame, 0);
  assert.equal(one.endFrame, 1);

  assert.throws(() => boundaryOverlapInterval(), TypeError);
  assert.throws(() => boundaryOverlapInterval(null), TypeError);
  assert.throws(() => boundaryOverlapInterval({ boundaryFrame: -1, durationFrames: 5 }), RangeError);
  assert.throws(() => boundaryOverlapInterval({ boundaryFrame: 1.5, durationFrames: 5 }), TypeError);
  assert.throws(() => boundaryOverlapInterval({ boundaryFrame: 10, durationFrames: 0 }), RangeError);
  assert.throws(() => boundaryOverlapInterval({ boundaryFrame: 10, durationFrames: 5, alignment: 'x' }), RangeError);
});

test('intersectIntervals: overlap, touching, disjoint', () => {
  assert.deepEqual(
    intersectIntervals({ startFrame: 0, endFrame: 10 }, { startFrame: 5, endFrame: 15 }),
    { startFrame: 5, endFrame: 10, durationFrames: 5 },
  );
  assert.equal(
    intersectIntervals({ startFrame: 0, endFrame: 10 }, { startFrame: 10, endFrame: 20 }),
    null,
  );
  assert.equal(
    intersectIntervals({ startFrame: 0, endFrame: 4 }, { startFrame: 10, endFrame: 20 }),
    null,
  );
  assert.deepEqual(
    intersectIntervals({ startFrame: 3, endFrame: 7 }, { startFrame: 3, endFrame: 7 }),
    { startFrame: 3, endFrame: 7, durationFrames: 4 },
  );
  assert.throws(
    () => intersectIntervals({ startFrame: 5, endFrame: 2 }, { startFrame: 0, endFrame: 4 }),
    RangeError,
  );
});

// ---------------------------------------------------------------------------
// buildRenderFilterPlan
// ---------------------------------------------------------------------------

test('buildRenderFilterPlan: dissolve maps to xfade fade with centered offset', () => {
  const plan = buildRenderFilterPlan(
    { kind: 'dissolve', durationFrames: 15, easing: 'ease_in_out' },
    { fps: 30, boundaryFrame: 90, alignment: 'center' },
  );
  assert.equal(plan.filterType, 'xfade');
  assert.equal(plan.transitionName, 'fade');
  assert.equal(plan.durationSeconds, 0.5);
  assert.equal(plan.offsetFrames, 83); // 90 - floor(15/2)=83
  assert.equal(plan.offsetSeconds, Number((83 / 30).toFixed(6)));
  assert.equal(plan.filterString, '[0:v][1:v]xfade=transition=fade:duration=0.5:offset=2.766667[v]');
  assert.deepEqual(plan.easingBezier, EASING_BEZIERS.ease_in_out);
  assert.deepEqual(plan.labels, { inputs: ['0:v', '1:v'], output: 'v' });
  assert.deepEqual(plan.interval, {
    boundaryFrame: 90,
    durationFrames: 15,
    alignment: 'center',
    leftFrames: 7,
    rightFrames: 8,
    startFrame: 83,
    endFrame: 98,
    leftOverlapFrames: 7,
    rightOverlapFrames: 8,
  });
});

test('buildRenderFilterPlan: start and end alignment offsets', () => {
  const start = buildRenderFilterPlan(
    { kind: 'crossfade', durationFrames: 10 },
    { fps: 25, boundaryFrame: 50, alignment: 'start' },
  );
  assert.equal(start.offsetFrames, 50);
  assert.equal(start.offsetSeconds, 2);

  const end = buildRenderFilterPlan(
    { kind: 'crossfade', durationFrames: 10 },
    { fps: 25, boundaryFrame: 50, alignment: 'end' },
  );
  assert.equal(end.offsetFrames, 40);
  assert.equal(end.offsetSeconds, 1.6);
});

test('buildRenderFilterPlan: wipe direction mapping', () => {
  const expected = {
    left: 'wipeleft',
    right: 'wiperight',
    up: 'wipeup',
    down: 'wipedown',
  };
  for (const direction of DIRECTIONS) {
    const plan = buildRenderFilterPlan(
      { kind: 'wipe', durationFrames: 12, direction },
      { fps: 24, boundaryFrame: 100 },
    );
    assert.equal(plan.transitionName, expected[direction]);
    assert.match(plan.filterString, new RegExp(`transition=${expected[direction]}`));
    assert.equal(XFADE_TRANSITION_NAMES.wipe[direction], expected[direction]);
  }
});

test('buildRenderFilterPlan: slide direction mapping', () => {
  const expected = {
    left: 'slideleft',
    right: 'slideright',
    up: 'slideup',
    down: 'slidedown',
  };
  for (const direction of DIRECTIONS) {
    const plan = buildRenderFilterPlan(
      { kind: 'slide', durationFrames: 8, direction },
      { fps: 30, boundaryFrame: 100 },
    );
    assert.equal(plan.transitionName, expected[direction]);
    assert.match(plan.filterString, new RegExp(`transition=${expected[direction]}`));
  }
});

test('buildRenderFilterPlan: fade_in uses fade filter at clip start', () => {
  const plan = buildRenderFilterPlan(
    { kind: 'fade_in', durationFrames: 15 },
    { fps: 30 },
  );
  assert.equal(plan.filterType, 'fade');
  assert.equal(plan.transitionName, null);
  assert.equal(plan.offsetFrames, 0);
  assert.equal(plan.offsetSeconds, 0);
  assert.equal(plan.durationSeconds, 0.5);
  assert.equal(plan.filterString, 'fade=t=in:st=0:d=0.5');
  assert.equal(plan.alignment, 'start');
  assert.equal(plan.interval.startFrame, 0);
  assert.equal(plan.interval.endFrame, 15);
});

test('buildRenderFilterPlan: fade_out uses clipDurationFrames', () => {
  const plan = buildRenderFilterPlan(
    { kind: 'fade_out', durationFrames: 12 },
    { fps: 24, boundaryFrame: 48, clipDurationFrames: 48 },
  );
  assert.equal(plan.filterType, 'fade');
  assert.equal(plan.offsetFrames, 36);
  assert.equal(plan.offsetSeconds, 1.5);
  assert.equal(plan.durationSeconds, 0.5);
  assert.equal(plan.filterString, 'fade=t=out:st=1.5:d=0.5');
  assert.equal(plan.alignment, 'end');
});

test('buildRenderFilterPlan: fade_out missing/short clip duration errors', () => {
  assert.throws(
    () => buildRenderFilterPlan({ kind: 'fade_out', durationFrames: 10 }, { fps: 30, boundaryFrame: 30 }),
    TypeError,
  );
  assert.throws(
    () => buildRenderFilterPlan(
      { kind: 'fade_out', durationFrames: 20 },
      { fps: 30, boundaryFrame: 10, clipDurationFrames: 10 },
    ),
    RangeError,
  );
});

test('buildRenderFilterPlan: fps / boundary / negative offset validation', () => {
  const input = { kind: 'dissolve', durationFrames: 10 };
  assert.throws(() => buildRenderFilterPlan(input, { fps: 0, boundaryFrame: 30 }), RangeError);
  assert.throws(() => buildRenderFilterPlan(input, { fps: NaN, boundaryFrame: 30 }), RangeError);
  assert.throws(() => buildRenderFilterPlan(input, { fps: 30 }), RangeError);
  assert.throws(() => buildRenderFilterPlan(input, { fps: 30, boundaryFrame: -1 }), RangeError);
  assert.throws(() => buildRenderFilterPlan(input, { fps: 30, boundaryFrame: 2 }), RangeError); // offset -3
  assert.throws(() => buildRenderFilterPlan(input, null), TypeError);
  assert.throws(
    () => buildRenderFilterPlan(
      { kind: 'wipe', durationFrames: 5, direction: 'none' },
      { fps: 30, boundaryFrame: 10 },
    ),
    RangeError,
  );
});

test('buildRenderFilterPlan: determinism and no mutation', () => {
  const input = { kind: 'wipe', durationFrames: 10, direction: 'up', easing: 'ease_out' };
  const options = { fps: 30, boundaryFrame: 60 };
  const snapshotInput = { ...input };
  const snapshotOptions = { ...options };
  const a = buildRenderFilterPlan(input, options);
  const b = buildRenderFilterPlan(input, options);
  assert.deepEqual(a, b);
  assert.deepEqual(input, snapshotInput);
  assert.deepEqual(options, snapshotOptions);
  assert.ok(Object.isFrozen(a));
});

// ---------------------------------------------------------------------------
// planTransition
// ---------------------------------------------------------------------------

test('planTransition: normal path combines interval and render plan', () => {
  const plan = planTransition(
    { kind: 'dissolve', durationFrames: 20, easing: 'ease_in' },
    {
      fps: 30,
      boundaryFrame: 120,
      leftHandleFrames: 20,
      rightHandleFrames: 20,
    },
  );
  assert.equal(plan.feasible, true);
  assert.equal(plan.shrunk, false);
  assert.equal(plan.durationFrames, 20);
  assert.equal(plan.interval.startFrame, 110);
  assert.equal(plan.interval.endFrame, 130);
  assert.equal(plan.render.filterString, '[0:v][1:v]xfade=transition=fade:duration=0.666667:offset=3.666667[v]');
  assert.equal(plan.fps, 30);
  assert.equal(plan.boundaryFrame, 120);
});

test('planTransition: handle shortage shrinks transition and render plan consistently', () => {
  const plan = planTransition(
    { kind: 'wipe', durationFrames: 60, direction: 'left' },
    {
      fps: 30,
      boundaryFrame: 100,
      leftHandleFrames: 3,
      rightHandleFrames: 5,
    },
  );
  // center cap min(2*3+1=7, 2*5=10)=7
  assert.equal(plan.durationFrames, 7);
  assert.equal(plan.shrunk, true);
  assert.equal(plan.reason, 'shrunk_for_handles');
  assert.equal(plan.render.durationFrames, 7);
  assert.equal(plan.render.transitionName, 'wipeleft');
  assert.equal(plan.interval.startFrame, 100 - 3);
  assert.equal(plan.interval.endFrame, 100 + 4);
  assert.match(plan.render.filterString, /duration=0\.233333/);
});

test('planTransition: fade_in default alignment start and clip shrink', () => {
  const plan = planTransition(
    { kind: 'fade_in', durationFrames: 30 },
    { fps: 30, clipDurationFrames: 12 },
  );
  assert.equal(plan.alignment, 'start');
  assert.equal(plan.durationFrames, 12);
  assert.equal(plan.reason, 'shrunk_for_clip');
  assert.equal(plan.interval.startFrame, 0);
  assert.equal(plan.interval.endFrame, 12);
  assert.equal(plan.render.filterString, 'fade=t=in:st=0:d=0.4');
});

test('planTransition: fade_out default alignment end', () => {
  const plan = planTransition(
    { kind: 'fade_out', durationFrames: 10 },
    { fps: 24, boundaryFrame: 48, clipDurationFrames: 48 },
  );
  assert.equal(plan.alignment, 'end');
  assert.equal(plan.interval.startFrame, 38);
  assert.equal(plan.interval.endFrame, 48);
  assert.equal(plan.render.filterString, 'fade=t=out:st=1.583333:d=0.416667');
});

test('planTransition: infeasible returns null interval/render', () => {
  const plan = planTransition(
    { kind: 'dissolve', durationFrames: 20 },
    {
      fps: 30,
      boundaryFrame: 100,
      leftHandleFrames: 0,
      rightHandleFrames: 0,
    },
  );
  assert.equal(plan.feasible, false);
  assert.equal(plan.durationFrames, 0);
  assert.equal(plan.reason, 'no_capacity');
  assert.equal(plan.interval, null);
  assert.equal(plan.render, null);
});

test('planTransition: invalid context', () => {
  const input = { kind: 'dissolve', durationFrames: 10 };
  assert.throws(() => planTransition(input, { fps: 0, boundaryFrame: 30 }), RangeError);
  assert.throws(() => planTransition(input, { fps: 30 }), RangeError);
  assert.throws(() => planTransition(input, null), TypeError);
  assert.throws(() => planTransition({ kind: 'nope', durationFrames: 5 }, { fps: 30, boundaryFrame: 10 }), RangeError);
});

test('framesToSeconds and defaultAlignmentForKind', () => {
  assert.equal(framesToSeconds(15, 30), 0.5);
  assert.equal(framesToSeconds(1, 24), Number((1 / 24).toFixed(6)));
  assert.equal(framesToSeconds(0, 30), 0);
  assert.throws(() => framesToSeconds(-1, 30), RangeError);
  assert.throws(() => framesToSeconds(1, 0), RangeError);

  assert.equal(defaultAlignmentForKind('fade_in'), 'start');
  assert.equal(defaultAlignmentForKind('fade_out'), 'end');
  assert.equal(defaultAlignmentForKind('dissolve'), 'center');
  assert.equal(defaultAlignmentForKind('wipe'), 'center');
  assert.equal(defaultAlignmentForKind('slide'), 'center');
  assert.deepEqual([...ALIGNMENTS], ['center', 'start', 'end']);
});
