import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMAND_VERSION, findGaps, navigateGaps, nextGap, prevGap,
  formatTime, describeGap, runOperation, serializeCommand, deserializeCommand,
} from '../src/modules/monta-timeline-gap-find-nav-ui-prep.mjs';

const timeline = {
  tracks: [
    { id: 'v1', clips: [{ start: 0, end: 10 }, { start: 10, end: 20 }, { start: 25, end: 40 }, { start: 38, end: 50 }] },
    { id: 'a1', clips: [{ start: 5, end: 12 }, { start: 30, end: 35 }] },
  ],
};

test('finds gaps per track, merges touching/overlapping clips', () => {
  assert.deepEqual(findGaps(timeline), [
    { trackId: 'v1', start: 20, end: 25, duration: 5 },
    { trackId: 'a1', start: 12, end: 30, duration: 18 },
  ]);
  assert.deepEqual(findGaps([{ id: 't', clips: [{ start: 0, end: 10 }, { start: 5, end: 15 }, { start: 15, end: 20 }] }]), []);
  assert.deepEqual(findGaps({ tracks: [] }), []);
});

test('applies minimum gap length filter', () => {
  const tl = [{ id: 't', clips: [{ start: 0, end: 10 }, { start: 10.4, end: 20 }, { start: 25, end: 30 }] }];
  assert.equal(findGaps(tl).length, 2);
  assert.deepEqual(findGaps(tl, { minGapMs: 1 }).map((g) => [g.start, g.end]), [[20, 25]]);
  assert.deepEqual(findGaps(tl, { minGapMs: 100 }), []);
});

test('next/prev navigation with cyclic wrap and no-wrap', () => {
  const gaps = findGaps(timeline); // starts 12 (a1), 20 (v1)
  assert.equal(nextGap(gaps, 0).gap.start, 12);
  assert.equal(nextGap(gaps, 12).gap.start, 20);
  assert.equal(nextGap(gaps, 20).gap.start, 12); // wrap
  assert.equal(prevGap(gaps, 0).gap.start, 20); // wrap
  assert.equal(prevGap(gaps, 20).gap.start, 12);
  assert.equal(prevGap(gaps, 15).gap.start, 12); // inside gap -> its start
  assert.equal(nextGap(gaps, 15).gap.start, 20);
  assert.equal(nextGap(gaps, 20, { wrap: false }), null);
  assert.equal(prevGap(gaps, 12, { wrap: false }), null);
  assert.equal(navigateGaps([], 0), null);
});

test('navigation returns playhead target and normalizes gap', () => {
  const r = nextGap([{ trackId: 't', start: 10, end: 15 }], 0);
  assert.deepEqual(r, {
    gap: { trackId: 't', start: 10, end: 15, duration: 5 },
    position: 10,
  });
});

test('display values format position and duration', () => {
  assert.equal(formatTime(0), '00:00.000');
  assert.equal(formatTime(61234), '01:01.234');
  assert.equal(formatTime(3661005), '1:01:01.005');
  const d = describeGap({ trackId: 'v1', start: 20000, end: 25000 });
  assert.equal(d.duration, 5000);
  assert.equal(d.startLabel, '00:20.000');
  assert.equal(d.endLabel, '00:25.000');
  assert.equal(d.durationLabel, '00:05.000');
});

test('rejects invalid timeline and option inputs', () => {
  assert.throws(() => findGaps(null), /timeline/);
  assert.throws(() => findGaps([{ id: 't', clips: [{ start: 0, end: 10 }] }, { id: 't', clips: [] }]), /duplicate/);
  assert.throws(() => findGaps([{ id: '', clips: [] }]), /track.id/);
  assert.throws(() => findGaps([{ id: 't', clips: [{ start: -1, end: 5 }] }]), /clip.start/);
  assert.throws(() => findGaps([{ id: 't', clips: [{ start: 5, end: 5 }] }]), /clip.end/);
  assert.throws(() => findGaps([{ id: 't', clips: [{ start: 0, end: Infinity }] }]), /clip.end/);
  assert.throws(() => findGaps(timeline, { minGapMs: -1 }), /minGapMs/);
  assert.throws(() => navigateGaps('bad', 0), /gaps/);
  assert.throws(() => navigateGaps([], -1), /playhead/);
  assert.throws(() => navigateGaps([], 0, { direction: 'up' }), /direction/);
  assert.throws(() => navigateGaps([], 0, { wrap: 'yes' }), /wrap/);
  assert.throws(() => describeGap({ trackId: 't', start: 5, end: 5 }), /gap.end/);
});

test('operation commands cover AI/recipe path', () => {
  const found = runOperation({ op: 'findGaps', timeline, minGapMs: 1 });
  assert.equal(found.gaps.length, 2);
  const moved = runOperation({ op: 'nextGap', timeline, minGapMs: 1, playhead: 0 });
  assert.equal(moved.result.gap.trackId, 'a1');
  assert.equal(moved.result.position, 12);
  const described = runOperation({ op: 'describeGap', gap: found.gaps[0] });
  assert.equal(described.gap.durationLabel, '00:00.005');
  assert.equal(describeGap(found.gaps[1]).durationLabel, '00:00.018');
  assert.throws(() => runOperation({ op: 'zoom' }), /unknown op/);
  assert.throws(() => runOperation(null), /command/);
});

test('command serialization round-trips', () => {
  const cmd = { op: 'nextGap', timeline, minGapMs: 1, playhead: 15, wrap: true };
  const json = serializeCommand(cmd);
  assert.equal(JSON.parse(json).v, COMMAND_VERSION);
  assert.deepEqual(deserializeCommand(json), cmd);
  assert.deepEqual(runOperation(deserializeCommand(json)), runOperation(cmd));
  assert.throws(() => deserializeCommand('{"v":999,"op":"findGaps"}'), /version/);
  assert.throws(() => deserializeCommand('[]'), /JSON object/);
  assert.throws(() => deserializeCommand('not json'), SyntaxError);
  assert.throws(() => serializeCommand({ op: 'nope' }), /invalid command/);
});
