import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PatchError, normalizeTimeline, createPatch, evaluatePatch, diffTimeline, applyPatch, serializePatch, deserializePatch,
} from '../src/modules/monta-ai-recipe-patch-apply-ui-prep.mjs';
const tl = () => ({ duration: 100, clips: [
  { id: 'a', start: 0, duration: 30, text: 'hello', volume: 1 },
  { id: 'b', start: 40, duration: 20, text: 'world', volume: 0.8 },
  { id: 'c', start: 70, duration: 10, text: 'tail', volume: 1 },
] });
const base = () => ({ timeline: tl(), items: [] });
const expectErr = (fn, code) => assert.throws(fn, (e) => e instanceof PatchError && e.code === code);
test('normalization defaults and freezing', () => {
  const p = createPatch({ timeline: { duration: 50, clips: [{ id: 'x', start: 0, duration: 10 }] } });
  assert.deepEqual(p.timeline.clips[0], { id: 'x', start: 0, duration: 10, text: '', volume: 1 });
  assert.deepEqual([p.locks, p.manualEdits, p.items], [[], [], []]);
  assert.equal(Object.isFrozen(p), true);
  assert.equal(Object.isFrozen(p.timeline.clips[0]), true);
  assert.equal(Object.isFrozen(normalizeTimeline(tl()).clips), true);
});
test('invalid timeline, locks, manual edits and items are rejected', () => {
  const bad = [
    [null, 'INVALID_PATCH'], [{ timeline: { duration: 0, clips: [] } }, 'INVALID_TIMELINE'],
    [{ timeline: { duration: 10, clips: [{ id: 'a', start: 5, duration: 10 }] } }, 'TIME_RANGE'],
    [{ timeline: { duration: 10, clips: [{ id: 'a', start: 0, duration: 5 }, { id: 'a', start: 5, duration: 5 }] } }, 'DUPLICATE_ID'],
    [{ ...base(), locks: [{ start: 5, end: 5 }] }, 'INVALID_LOCK'], [{ ...base(), locks: [{ start: 0, end: 200 }] }, 'INVALID_LOCK'],
    [{ ...base(), manualEdits: [{ clipId: 'zz', field: 'text' }] }, 'INVALID_MANUAL_EDIT'],
    [{ ...base(), manualEdits: [{ clipId: 'a', field: 'nope' }] }, 'INVALID_MANUAL_EDIT'],
    [{ ...base(), items: [{ id: 'i', type: 'move', clipId: 'zz', start: 0 }] }, 'UNKNOWN_CLIP'],
    [{ ...base(), items: [{ id: 'i', type: 'blur', clipId: 'a' }] }, 'INVALID_ITEM'],
    [{ ...base(), items: [{ id: '', type: 'move', clipId: 'a', start: 0 }] }, 'INVALID_ITEM'],
    [{ ...base(), items: [{ id: 'i', type: 'move', clipId: 'a', start: 0 }, { id: 'i', type: 'text', clipId: 'a', text: 'x' }] }, 'DUPLICATE_ID'],
    [{ ...base(), items: [{ id: 'i', type: 'move', clipId: 'a', start: 80 }] }, 'TIME_RANGE'],
    [{ ...base(), items: [{ id: 'i', type: 'move', clipId: 'a', start: -1 }] }, 'TIME_RANGE'],
    [{ ...base(), items: [{ id: 'i', type: 'trim', clipId: 'a', duration: 0 }] }, 'TIME_RANGE'],
    [{ ...base(), items: [{ id: 'i', type: 'trim', clipId: 'b', duration: 70 }] }, 'TIME_RANGE'],
    [{ ...base(), items: [{ id: 'i', type: 'text', clipId: 'a', text: 'x'.repeat(201) }] }, 'VALUE_RANGE'],
    [{ ...base(), items: [{ id: 'i', type: 'volume', clipId: 'a', volume: 2.1 }] }, 'VALUE_RANGE'],
    [{ ...base(), items: [{ id: 'i', type: 'volume', clipId: 'a', volume: Number.NaN }] }, 'VALUE_RANGE'],
    [{ ...base(), items: [{ id: 'm', type: 'move', clipId: 'a', start: 80 }, { id: 't', type: 'trim', clipId: 'a', duration: 30 }] }, 'TIME_RANGE'],
  ];
  for (const [input, code] of bad) expectErr(() => createPatch(input), code);
});
test('conflict evaluation reports locked range and manual edit reasons', () => {
  const p = createPatch({
    timeline: tl(), locks: [{ start: 45, end: 55, label: 'manual cut' }],
    manualEdits: [{ clipId: 'a', field: 'text' }, { clipId: 'a', field: 'start' }],
    items: [
      { id: 'm', type: 'move', clipId: 'a', start: 10 }, { id: 't', type: 'text', clipId: 'a', text: 'new' },
      { id: 'v', type: 'volume', clipId: 'c', volume: 0.5 }, { id: 'tb', type: 'text', clipId: 'b', text: 'locked' },
    ],
  });
  const view = evaluatePatch(p);
  assert.deepEqual(view.map((v) => [v.id, v.status, v.reasons]), [
    ['m', 'conflict', ['MANUAL_EDIT']], ['t', 'conflict', ['MANUAL_EDIT']], ['v', 'ok', []], ['tb', 'conflict', ['LOCKED_RANGE']],
  ]);
  const both = createPatch({
    timeline: tl(), locks: [{ start: 0, end: 10 }], manualEdits: [{ clipId: 'a', field: 'duration' }],
    items: [{ id: 't', type: 'trim', clipId: 'a', duration: 20 }],
  });
  assert.deepEqual(evaluatePatch(both)[0].reasons, ['LOCKED_RANGE', 'MANUAL_EDIT']);
  expectErr(() => evaluatePatch({}), 'INVALID_PATCH');
});
test('full apply updates clip fields and produces before/after diff summary', () => {
  const p = createPatch({ timeline: tl(), items: [
    { id: 'm', type: 'move', clipId: 'a', start: 5 }, { id: 'tr', type: 'trim', clipId: 'a', duration: 25 },
    { id: 'tx', type: 'text', clipId: 'a', text: 'hi' }, { id: 'vol', type: 'volume', clipId: 'b', volume: 0.4 },
  ] });
  const res = applyPatch(p);
  assert.deepEqual(res.applied, ['m', 'tr', 'tx', 'vol']);
  assert.deepEqual(res.skipped, []);
  assert.deepEqual(res.timeline.clips[0], { id: 'a', start: 5, duration: 25, text: 'hi', volume: 1 });
  assert.deepEqual(res.timeline.clips[1], { id: 'b', start: 40, duration: 20, text: 'world', volume: 0.4 });
  assert.equal(p.timeline.clips[0].start, 0);
  assert.equal(res.diff.totalChanges, 4);
  assert.deepEqual(res.diff.clips.map((c) => c.clipId), ['a', 'b']);
  assert.deepEqual(res.diff.clips[0].changes.map((c) => c.field), ['start', 'duration', 'text']);
  assert.deepEqual(res.diff.clips[0].changes[0], { field: 'start', before: 0, after: 5 });
});
test('partial selection skips unselected items and auto-includes move/trim dependency', () => {
  const p = createPatch({ timeline: tl(), items: [
    { id: 'm', type: 'move', clipId: 'a', start: 10 }, { id: 'tr', type: 'trim', clipId: 'a', duration: 15 },
    { id: 'tx', type: 'text', clipId: 'b', text: 'changed' },
  ] });
  const res = applyPatch(p, { selected: ['m'] });
  assert.deepEqual(res.applied, ['m', 'tr']);
  assert.deepEqual(res.skipped, [{ id: 'tx', reason: 'NOT_SELECTED' }]);
  assert.deepEqual(res.timeline.clips[0], { id: 'a', start: 10, duration: 15, text: 'hello', volume: 1 });
  assert.equal(res.timeline.clips[1].text, 'world');
  const res2 = applyPatch(p, { selected: ['tr'] });
  assert.deepEqual(res2.applied, ['m', 'tr']);
  assert.equal(res2.timeline.clips[0].start, 10);
});
test('dependency group is atomic when one item conflicts', () => {
  const p = createPatch({
    timeline: tl(), locks: [{ start: 60, end: 70 }], manualEdits: [{ clipId: 'a', field: 'duration' }],
    items: [{ id: 'm', type: 'move', clipId: 'a', start: 10 }, { id: 'tr', type: 'trim', clipId: 'a', duration: 15 }],
  });
  const res = applyPatch(p, { selected: ['m'] });
  assert.deepEqual(res.applied, []);
  assert.deepEqual(res.skipped, [{ id: 'm', reason: 'DEPENDENCY_CONFLICT' }, { id: 'tr', reason: 'MANUAL_EDIT' }]);
  assert.equal(res.timeline, p.timeline);
  assert.equal(res.diff.totalChanges, 0);
  const p2 = createPatch({
    timeline: tl(), locks: [{ start: 50, end: 60 }],
    items: [{ id: 'm', type: 'move', clipId: 'a', start: 50 }, { id: 'tr', type: 'trim', clipId: 'a', duration: 15 }],
  });
  const r2 = applyPatch(p2, { selected: ['tr'] });
  assert.deepEqual(r2.skipped, [{ id: 'm', reason: 'LOCKED_RANGE' }, { id: 'tr', reason: 'DEPENDENCY_CONFLICT' }]);
  assert.deepEqual(r2.applied, []);
});
test('no-op apply returns same timeline reference; invalid selection rejected', () => {
  const p = createPatch({ timeline: tl(), items: [{ id: 'tx', type: 'text', clipId: 'a', text: 'x' }] });
  const res = applyPatch(p, { selected: [] });
  assert.equal(res.timeline, p.timeline);
  assert.deepEqual(res.skipped, [{ id: 'tx', reason: 'NOT_SELECTED' }]);
  expectErr(() => applyPatch(p, { selected: ['missing'] }), 'UNKNOWN_ITEM');
  expectErr(() => applyPatch(p, { selected: 'tx' }), 'INVALID_SELECTION');
  expectErr(() => applyPatch(p, { selected: null }), 'INVALID_SELECTION');
  expectErr(() => applyPatch({}), 'INVALID_PATCH');
  assert.deepEqual(diffTimeline(p.timeline, p.timeline), { clips: [], totalChanges: 0 });
});
test('serialization round-trips and rejects malformed or unsupported payloads', () => {
  const p = createPatch({
    timeline: tl(), locks: [{ start: 5, end: 10, label: 'hold' }], manualEdits: [{ clipId: 'a', field: 'text' }],
    items: [
      { id: 'm', type: 'move', clipId: 'a', start: 10 }, { id: 'tr', type: 'trim', clipId: 'a', duration: 20 },
      { id: 'vol', type: 'volume', clipId: 'b', volume: 1.5 },
    ],
  });
  const round = deserializePatch(serializePatch(p));
  assert.deepEqual(round, p);
  assert.equal(Object.isFrozen(round), true);
  assert.deepEqual(applyPatch(round).timeline, applyPatch(p).timeline);
  expectErr(() => deserializePatch(123), 'INVALID_JSON');
  expectErr(() => deserializePatch('{bad'), 'INVALID_JSON');
  expectErr(() => deserializePatch(JSON.stringify({ version: 99 })), 'UNSUPPORTED_VERSION');
  expectErr(() => deserializePatch(JSON.stringify({ version: 1, timeline: tl(), items: [{ id: 'x', type: 'move', clipId: 'zz', start: 0 }] })), 'UNKNOWN_CLIP');
});
