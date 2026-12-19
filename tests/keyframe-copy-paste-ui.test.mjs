import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLIPBOARD_VERSION,
  PASTE_ANCHORS,
  CONFLICT_POLICIES,
  createClipboard,
  serializeClipboard,
  deserializeClipboard,
  pasteKeyframes,
  revertPaste,
} from '../src/modules/keyframe-copy-paste-ui.mjs';

const kf = (property, time, value, extras = {}) => ({ property, time, value, ...extras });

test('createClipboard filters properties, preserves offsets/extras, drops id', () => {
  const source = [
    { id: 'a', property: 'x', time: 10, value: 1, easing: 'linear' },
    { id: 'b', property: 'y', time: 12, value: 2 },
    { id: 'c', property: 'x', time: 15, value: 3, easing: 'ease' },
  ];
  const cb = createClipboard(source, { properties: ['x'], sourceClipId: 'clip-1' });
  assert.equal(cb.version, CLIPBOARD_VERSION);
  assert.equal(cb.originTime, 10);
  assert.equal(cb.sourceClipId, 'clip-1');
  assert.deepEqual(cb.entries, [
    { property: 'x', offset: 0, value: 1, easing: 'linear' },
    { property: 'x', offset: 5, value: 3, easing: 'ease' },
  ]);
  assert.ok(!('id' in cb.entries[0]));
});

test('createClipboard supports all properties, explicit origin, empty input, validation', () => {
  const cb = createClipboard([kf('a', 5, 1), kf('b', 8, 2)], { originTime: 4 });
  assert.equal(cb.originTime, 4);
  assert.deepEqual(cb.entries.map((e) => [e.property, e.offset]), [['a', 1], ['b', 4]]);
  assert.deepEqual(createClipboard([]).entries, []);
  assert.equal(createClipboard([]).originTime, 0);
  assert.throws(() => createClipboard([{ property: 'x', time: 1 }]), /value/);
  assert.throws(() => createClipboard([], { properties: 'x' }), /array/);
});

test('serialize/deserialize round-trips and rejects invalid payloads', () => {
  const cb = createClipboard([kf('opacity', 1, 0.5, { easing: 'ease' })], { sourceClipId: 'c1' });
  const json = serializeClipboard(cb);
  assert.equal(typeof json, 'string');
  assert.deepEqual(deserializeClipboard(json), cb);
  assert.throws(() => deserializeClipboard('{bad'), /JSON/);
  assert.throws(() => deserializeClipboard(JSON.stringify({ ...cb, version: 2 })), /version/);
  assert.throws(
    () => deserializeClipboard(JSON.stringify({ ...cb, entries: [{ property: 'x', offset: 0 }] })),
    /value/,
  );
});

test('paste at playhead computes absolute times from offsets', () => {
  const cb = createClipboard([kf('x', 10, 1), kf('x', 12, 3)]);
  const res = pasteKeyframes([kf('x', 0, 9)], cb, {
    anchor: PASTE_ANCHORS.PLAYHEAD,
    playheadTime: 20,
    clip: { id: 't', start: 0, end: 100 },
  });
  assert.deepEqual(res.keyframes, [kf('x', 0, 9), kf('x', 20, 1), kf('x', 22, 3)]);
  assert.equal(res.inserted.length, 2);
  assert.equal(res.overwritten.length, 0);
});

test('paste at clip-start anchors to clip.start', () => {
  const cb = createClipboard([kf('x', 10, 1), kf('x', 15, 3)]);
  const res = pasteKeyframes([], cb, {
    anchor: PASTE_ANCHORS.CLIP_START,
    clip: { id: 't', start: 5, end: 30 },
  });
  assert.deepEqual(res.keyframes.map((k) => [k.time, k.value]), [[5, 1], [10, 3]]);
  assert.throws(() => pasteKeyframes([], cb, { anchor: PASTE_ANCHORS.CLIP_START }), /clip.start/);
});

test('paste at original time excludes out-of-range keyframes', () => {
  const cb = createClipboard([kf('x', 10, 1), kf('x', 12, 2), kf('x', 25, 3)]);
  const res = pasteKeyframes([], cb, {
    anchor: PASTE_ANCHORS.ORIGINAL,
    clip: { id: 't', start: 5, end: 20 },
  });
  assert.deepEqual(res.keyframes.map((k) => [k.time, k.value]), [[10, 1], [12, 2]]);
  assert.deepEqual(res.excluded.map((e) => e.time), [25]);
});

test('clip range is inclusive on both boundaries', () => {
  const cb = createClipboard([kf('x', 0, 1), kf('x', 5, 2), kf('x', 5.5, 3)]);
  const res = pasteKeyframes([], cb, { playheadTime: 5, clip: { start: 0, end: 10 } });
  assert.deepEqual(res.keyframes.map((k) => k.time), [5, 10]);
  assert.deepEqual(res.excluded.map((e) => e.time), [10.5]);
});

test('overwrite policy replaces existing keyframes and records them', () => {
  const cb = createClipboard([kf('x', 10, 5), kf('x', 12, 6)]);
  const existing = [kf('x', 11, 1, { id: 'old' }), kf('y', 11, 2)];
  const res = pasteKeyframes(existing, cb, { playheadTime: 11 });
  assert.deepEqual(res.keyframes, [kf('x', 11, 5), kf('y', 11, 2), kf('x', 13, 6)]);
  assert.deepEqual(res.overwritten, [{ property: 'x', time: 11, value: 1, id: 'old' }]);
  assert.equal(res.undo.targetClipId, null);
});

test('skip policy keeps existing and records skipped entries', () => {
  const cb = createClipboard([kf('x', 10, 5), kf('x', 12, 6)]);
  const res = pasteKeyframes([kf('x', 10, 1)], cb, { playheadTime: 10, conflictPolicy: 'skip' });
  assert.deepEqual(res.keyframes, [kf('x', 10, 1), kf('x', 12, 6)]);
  assert.equal(res.skipped.length, 1);
  assert.equal(res.skipped[0].time, 10);
  assert.equal(res.overwritten.length, 0);
});

test('shift policy moves colliding keyframes forward and skips out-of-range', () => {
  const cb = createClipboard([kf('x', 10, 5), kf('x', 12, 6)]);
  const res = pasteKeyframes([kf('x', 10, 1), kf('x', 11, 2)], cb, {
    playheadTime: 10,
    conflictPolicy: CONFLICT_POLICIES.SHIFT,
    shiftStep: 1,
  });
  assert.deepEqual(res.keyframes.map((k) => [k.time, k.value]), [[10, 1], [11, 2], [12, 5], [13, 6]]);

  const clipped = pasteKeyframes([kf('x', 10, 1), kf('x', 11, 2)], createClipboard([kf('x', 0, 5)]), {
    playheadTime: 10,
    conflictPolicy: 'shift',
    clip: { start: 0, end: 11 },
  });
  assert.deepEqual(clipped.keyframes.map((k) => k.time), [10, 11]);
  assert.deepEqual(clipped.excluded.map((e) => e.time), [12]);
});

test('valueScale and invert transform numeric values only', () => {
  const cb = createClipboard([kf('opacity', 10, 0.5), kf('volume', 10, -2)]);
  const res = pasteKeyframes([], cb, { playheadTime: 0, valueScale: 2, invert: true });
  assert.deepEqual(res.keyframes.map((k) => [k.property, k.value]), [['opacity', -1], ['volume', 4]]);
  const colorCb = createClipboard([kf('color', 0, [1, 2, 3])]);
  assert.deepEqual(pasteKeyframes([], colorCb).keyframes[0].value, [1, 2, 3]);
  assert.throws(() => pasteKeyframes([], colorCb, { valueScale: 2 }), /finite number/);
});

test('undo info reverts overwritten and inserted keyframes', () => {
  const existing = [kf('x', 11, 1, { id: 'old' }), kf('y', 20, 9)];
  const cb = createClipboard([kf('x', 10, 5), kf('x', 12, 6)]);
  const res = pasteKeyframes(existing, cb, { playheadTime: 11 });
  assert.equal(res.keyframes.length, 3);
  assert.deepEqual(revertPaste(res.keyframes, res.undo), existing);

  const insertedOnly = pasteKeyframes([kf('a', 5, 1)], createClipboard([kf('b', 1, 2)]), { playheadTime: 1 });
  assert.deepEqual(revertPaste(insertedOnly.keyframes, insertedOnly.undo), [kf('a', 5, 1)]);
});

test('paste-time property filter limits pasted entries', () => {
  const cb = createClipboard([kf('x', 0, 1), kf('y', 0, 2), kf('x', 1, 3)]);
  const res = pasteKeyframes([], cb, { playheadTime: 10, properties: ['y'] });
  assert.deepEqual(res.keyframes, [kf('y', 10, 2)]);
});

test('paste does not mutate existing keyframes or clipboard', () => {
  const existing = [kf('x', 10, 1)];
  const cb = createClipboard([kf('x', 0, 5, { easing: 'linear' })]);
  const existingSnapshot = structuredClone(existing);
  const cbSnapshot = structuredClone(cb);
  pasteKeyframes(existing, cb, { playheadTime: 10, valueScale: 2 });
  assert.deepEqual(existing, existingSnapshot);
  assert.deepEqual(cb, cbSnapshot);
});

test('paste preserves extras and original fractional times, drops ids', () => {
  const cb = createClipboard([kf('x', 10.1, 1, { easing: 'ease', id: 'z' }), kf('x', 10.2, 2)]);
  const res = pasteKeyframes([], cb, { anchor: PASTE_ANCHORS.ORIGINAL });
  assert.deepEqual(res.keyframes, [kf('x', 10.1, 1, { easing: 'ease' }), kf('x', 10.2, 2)]);
});

test('paste validates options and inputs', () => {
  const cb = createClipboard([kf('x', 0, 1)]);
  assert.throws(() => pasteKeyframes([], cb, { anchor: 'nope' }), /anchor/);
  assert.throws(() => pasteKeyframes([], cb, { conflictPolicy: 'nope' }), /policy/);
  assert.throws(() => pasteKeyframes([], cb, { conflictPolicy: 'shift', shiftStep: 0 }), /shiftStep/);
  assert.throws(() => pasteKeyframes([], cb, { clip: { start: 5, end: 1 } }), /clip.start/);
  assert.throws(() => pasteKeyframes([{ property: 'x', time: NaN, value: 1 }], cb), /time/);
});
