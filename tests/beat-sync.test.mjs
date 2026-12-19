import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateBeats,
  validateLockedRegions,
  snapToBeat,
  snapCuts,
  enforceMinClipLength,
  generateCandidateCuts,
  planBeatSyncCuts,
} from '../src/modules/beat-sync.mjs';

test('validateBeats: empty list is valid', () => {
  assert.deepEqual(validateBeats([]), []);
});

test('validateBeats: sorts, dedupes and accepts { time } objects', () => {
  assert.deepEqual(validateBeats([2, 0.5, { time: 1.5 }, 0.5, 2]), [0.5, 1.5, 2]);
});

test('validateBeats: rejects malformed input', () => {
  assert.throws(() => validateBeats(null), TypeError);
  assert.throws(() => validateBeats('0.5'), TypeError);
  assert.throws(() => validateBeats([NaN]), RangeError);
  assert.throws(() => validateBeats([Infinity]), RangeError);
  assert.throws(() => validateBeats([-1]), RangeError);
  assert.throws(() => validateBeats([{ time: '1' }]), TypeError);
  assert.throws(() => validateBeats([null]), TypeError);
});

test('validateLockedRegions: merges overlapping and adjacent regions', () => {
  assert.deepEqual(
    validateLockedRegions([[3, 4], [1, 2.5], { start: 2.2, end: 3.5 }], 10),
    [{ start: 1, end: 4 }],
  );
  assert.deepEqual(validateLockedRegions([], 10), []);
});

test('validateLockedRegions: rejects invalid regions', () => {
  assert.throws(() => validateLockedRegions(null), TypeError);
  assert.throws(() => validateLockedRegions([[2, 1]]), RangeError);
  assert.throws(() => validateLockedRegions([[-1, 1]]), RangeError);
  assert.throws(() => validateLockedRegions([[0, NaN]]), TypeError);
  assert.throws(() => validateLockedRegions([[0, 12]], 10), RangeError);
});

test('snapToBeat: snaps within tolerance and rejects outside tolerance', () => {
  const beats = [1, 2, 3];
  const snapped = snapToBeat(1.03, beats, 0.05);
  assert.equal(snapped.time, 1);
  assert.equal(snapped.beatIndex, 0);
  assert.ok(Math.abs(snapped.delta - -0.03) < 1e-9);
  assert.equal(snapToBeat(1.2, beats, 0.05), null);
  assert.equal(snapToBeat(1, [], 0.05), null);
});

test('snapToBeat: tie prefers the earlier beat', () => {
  const result = snapToBeat(1.5, [1, 2], 0.6);
  assert.equal(result.time, 1);
  assert.equal(result.beatIndex, 0);
});

test('snapToBeat: rejects invalid time or tolerance', () => {
  assert.throws(() => snapToBeat(-1, [1], 0.1), RangeError);
  assert.throws(() => snapToBeat(1, [1], -0.1), RangeError);
  assert.throws(() => snapToBeat(1, [1], NaN), TypeError);
});

test('snapCuts: snaps non-locked cuts and preserves locked cuts', () => {
  const records = snapCuts([0.98, 2.04, 4.9], [1, 2, 3, 5], {
    tolerance: 0.1,
    lockedRegions: [[1.8, 2.2]],
  });
  assert.deepEqual(
    records.map(({ time, original, beatIndex, locked }) => ({
      time,
      original,
      beatIndex,
      locked,
    })),
    [
      { time: 1, original: 0.98, beatIndex: 0, locked: false },
      { time: 2.04, original: 2.04, beatIndex: null, locked: true },
      { time: 5, original: 4.9, beatIndex: 3, locked: false },
    ],
  );
  assert.ok(Math.abs(records[0].delta - 0.02) < 1e-9);
  assert.ok(Math.abs(records[2].delta - 0.1) < 1e-9);
});

test('snapCuts: cuts outside tolerance are left untouched', () => {
  const records = snapCuts([1.4], [1, 2], { tolerance: 0.1 });
  assert.equal(records.length, 1);
  assert.equal(records[0].time, 1.4);
  assert.equal(records[0].beatIndex, null);
  assert.equal(records[0].source, 'snapped');
});

test('enforceMinClipLength: drops cuts that violate minimum spacing', () => {
  assert.deepEqual(
    enforceMinClipLength([0, 0.2, 0.6, 1.0, 1.1, 2.0], 0.5, { duration: 2.5 }),
    [0, 0.6, 1.1, 2.0],
  );
});

test('enforceMinClipLength: enforces start and end boundaries', () => {
  assert.deepEqual(
    enforceMinClipLength([0.1, 0.8, 1.4, 1.9], 0.5, { duration: 2 }),
    [0.8, 1.4],
  );
});

test('enforceMinClipLength: locked cuts win over nearby non-locked cuts', () => {
  assert.deepEqual(
    enforceMinClipLength([0.2, 0.4, 0.6, 1.2], 0.5, {
      duration: 2,
      lockedRegions: [[0.35, 0.45]],
    }),
    [0.4, 1.2],
  );
});

test('enforceMinClipLength: overlapping locked regions are merged', () => {
  assert.deepEqual(
    enforceMinClipLength([0.4, 0.5, 1.2], 0.5, {
      duration: 2,
      lockedRegions: [[0.3, 0.45], [0.42, 0.55]],
    }),
    [0.4, 0.5, 1.2],
  );
});

test('enforceMinClipLength: rejects invalid arguments', () => {
  assert.throws(() => enforceMinClipLength([1], 0), RangeError);
  assert.throws(() => enforceMinClipLength([1], 0.5, { duration: -1 }), RangeError);
  assert.throws(() => enforceMinClipLength([NaN], 0.5), TypeError);
});

test('generateCandidateCuts: empty beats produce no candidates', () => {
  assert.deepEqual(
    generateCandidateCuts({ beats: [], duration: 10, minClipLength: 0.5 }),
    [],
  );
});

test('generateCandidateCuts: builds beat candidates respecting min clip length', () => {
  assert.deepEqual(
    generateCandidateCuts({
      beats: [0, 0.5, 1.0, 1.2, 1.5, 2.0, 2.3, 3.0],
      duration: 3,
      minClipLength: 0.4,
    }),
    [0.5, 1.0, 1.5, 2.0],
  );
});

test('generateCandidateCuts: excludes beats inside locked regions', () => {
  assert.deepEqual(
    generateCandidateCuts({
      beats: [0.5, 1.0, 1.5, 2.0, 2.5, 3.0],
      duration: 4,
      minClipLength: 0.4,
      lockedRegions: [[1.2, 2.2]],
    }),
    [0.5, 1.0, 2.5, 3.0],
  );
});

test('generateCandidateCuts: overlapping locked regions do not duplicate or leak cuts', () => {
  assert.deepEqual(
    generateCandidateCuts({
      beats: [0.5, 1.0, 1.5, 2.0, 2.5, 3.0],
      duration: 4,
      minClipLength: 0.4,
      lockedRegions: [[1.2, 1.8], [1.6, 2.2]],
    }),
    [0.5, 1.0, 2.5, 3.0],
  );
});

test('generateCandidateCuts: min clip length longer than duration yields no cuts', () => {
  assert.deepEqual(
    generateCandidateCuts({ beats: [1, 2, 3], duration: 2, minClipLength: 3 }),
    [],
  );
});

test('generateCandidateCuts: snaps existing cuts and preserves locked existing cuts', () => {
  const cuts = generateCandidateCuts({
    beats: [1, 2, 3, 4],
    duration: 5,
    minClipLength: 0.5,
    tolerance: 0.1,
    cuts: [1.04, 2.5],
    lockedRegions: [[1.8, 2.6]],
  });
  assert.deepEqual(cuts, [1, 2.5, 3, 4]);
});

test('planBeatSyncCuts: returns detailed records and does not mutate inputs', () => {
  const beats = [1, 2, 3, 4];
  const cuts = [1.03, 2.02];
  const lockedRegions = [[2.0, 2.5]];
  const snapshot = JSON.stringify({ beats, cuts, lockedRegions });

  const plan = planBeatSyncCuts({
    beats,
    cuts,
    lockedRegions,
    duration: 5,
    minClipLength: 0.5,
    tolerance: 0.1,
  });

  assert.equal(JSON.stringify({ beats, cuts, lockedRegions }), snapshot);
  assert.deepEqual(plan.beats, [1, 2, 3, 4]);
  assert.deepEqual(plan.lockedRegions, [{ start: 2, end: 2.5 }]);

  const lockedRecord = plan.cuts.find((cut) => cut.time === 2.02);
  assert.equal(lockedRecord.source, 'locked');
  assert.equal(lockedRecord.locked, true);

  const snappedRecord = plan.cuts.find((cut) => cut.time === 1);
  assert.equal(snappedRecord.source, 'snapped');
  assert.equal(snappedRecord.original, 1.03);
  assert.ok(Math.abs(snappedRecord.delta - -0.03) < 1e-9);

  // Locked cut at 2.02 blocks nearby beat 2 and beat 3? beat 2 is in locked
  // region and excluded; beat 3 is 0.98 away from 2.02 so it stays.
  assert.deepEqual(
    plan.cuts.map((cut) => cut.time),
    [1, 2.02, 3, 4],
  );
});

test('planBeatSyncCuts: rejects invalid inputs', () => {
  assert.throws(() => planBeatSyncCuts({ duration: 5, minClipLength: 0.5 }), TypeError);
  assert.throws(() => planBeatSyncCuts({ beats: [], duration: 0, minClipLength: 0.5 }), RangeError);
  assert.throws(() => planBeatSyncCuts({ beats: [], duration: 5, minClipLength: 0.5, tolerance: -1 }), RangeError);
  assert.throws(() => planBeatSyncCuts({ beats: [], duration: 5, minClipLength: 0.5, cuts: [NaN] }), TypeError);
  assert.throws(() => planBeatSyncCuts({ beats: [], duration: 5, minClipLength: 0.5, lockedRegions: [[4, 6]] }), RangeError);
});

test('planBeatSyncCuts: is deterministic and pure across repeated calls', () => {
  const options = {
    beats: [0.5, 1.0, 1.5, 2.0],
    duration: 3,
    minClipLength: 0.5,
    lockedRegions: [[1.4, 1.6]],
  };
  assert.deepEqual(planBeatSyncCuts(options), planBeatSyncCuts(options));
});
