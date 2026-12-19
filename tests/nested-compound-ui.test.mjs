import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REASON_CODES,
  createState,
  validateState,
  detectCycle,
  wrapSelection,
  previewWrap,
  commitWrap,
  cancelWrap,
  unwrapCompound,
  enterCompound,
  exitCompound,
  getEditPath,
  serializeState,
  deserializeState,
} from '../src/modules/nested-compound-ui.mjs';

const baseClips = () => [
  { id: 'v1', sequenceId: 'main', track: 0, start: 0, end: 30, source: 'a.mp4' },
  { id: 'v2', sequenceId: 'main', track: 0, start: 40, end: 70, source: 'b.mp4' },
  { id: 'a1', sequenceId: 'main', track: 1, start: 10, end: 50, source: 'c.wav' },
  { id: 'v3', sequenceId: 'main', track: 0, start: 100, end: 130, source: 'd.mp4' },
];

const wrapOk = (state, ids, opts) => {
  const res = wrapSelection(state, ids, opts);
  assert.equal(res.ok, true, JSON.stringify(res.reason));
  return res;
};

test('createState clones input clips and sets defaults', () => {
  const clips = baseClips();
  const state = createState(clips);
  assert.equal(state.version, 1);
  assert.equal(state.maxDepth, 3);
  assert.deepEqual(state.clips, clips);
  assert.notEqual(state.clips[0], clips[0]);
  clips[0].start = 999;
  assert.equal(state.clips[0].start, 0);
  assert.deepEqual(state.compounds, {});
  assert.deepEqual(state.editStack, []);
});

test('wrap rejects empty selection', () => {
  const state = createState(baseClips());
  for (const sel of [[], { selectedIds: [] }, { ids: [] }]) {
    const res = wrapSelection(state, sel);
    assert.equal(res.ok, false);
    assert.equal(res.reason.code, REASON_CODES.EMPTY_SELECTION);
  }
});

test('wrap rejects invalid selection container or ids', () => {
  const state = createState(baseClips());
  for (const sel of [null, undefined, 'v1', 123, [1], ['']]) {
    const res = wrapSelection(state, sel);
    assert.equal(res.ok, false);
    assert.equal(res.reason.code, REASON_CODES.INVALID_SELECTION);
  }
});

test('wrap rejects single clip including duplicated single id', () => {
  const state = createState(baseClips());
  for (const sel of [['v1'], ['v1', 'v1'], { selectedIds: ['v2'] }]) {
    const res = wrapSelection(state, sel);
    assert.equal(res.ok, false);
    assert.equal(res.reason.code, REASON_CODES.SINGLE_CLIP);
  }
});

test('wrap rejects unknown clip id', () => {
  const state = createState(baseClips());
  const res = wrapSelection(state, ['v1', 'nope']);
  assert.equal(res.ok, false);
  assert.equal(res.reason.code, REASON_CODES.UNKNOWN_CLIP);
  assert.equal(res.reason.clipId, 'nope');
});

test('wrap rejects clips from different sequences', () => {
  const clips = baseClips();
  clips[1].sequenceId = 'other';
  const state = createState(clips);
  const res = wrapSelection(state, ['v1', 'v2']);
  assert.equal(res.ok, false);
  assert.equal(res.reason.code, REASON_CODES.MIXED_SEQUENCES);
});

test('wrap rejects mixed numeric and string track types', () => {
  const clips = baseClips();
  clips[2].track = 'A1';
  const state = createState(clips);
  const res = wrapSelection(state, ['v1', 'a1']);
  assert.equal(res.ok, false);
  assert.equal(res.reason.code, REASON_CODES.MIXED_TRACK_TYPES);
});

test('wrap produces one compound clip and preserves order, gaps, and track offsets', () => {
  const state = createState(baseClips());
  const res = wrapOk(state, ['v1', 'v2', 'a1'], { name: 'Scene A' });
  assert.equal(res.state.clips.length, 2);
  assert.equal(res.clip.kind, 'compound');
  assert.equal(res.clip.id, res.compoundId);
  assert.equal(res.clip.track, 0);
  assert.equal(res.clip.start, 0);
  assert.equal(res.clip.end, 70);
  assert.equal(res.clip.depth, 1);
  assert.equal(res.clip.name, 'Scene A');
  assert.deepEqual(res.state.clips.map((c) => c.id), [res.compoundId, 'v3']);
  const comp = res.state.compounds[res.compoundId];
  assert.equal(comp.start, 0);
  assert.equal(comp.end, 70);
  assert.equal(comp.depth, 1);
  assert.deepEqual(comp.items.map((it) => it.clipId), ['v1', 'v2', 'a1']);
  assert.deepEqual(comp.items.map((it) => it.offset), [0, 40, 10]);
  assert.deepEqual(comp.items.map((it) => it.duration), [30, 30, 40]);
  assert.deepEqual(comp.items.map((it) => it.trackOffset), [0, 0, 1]);
  assert.equal(comp.items[1].clip.start, 40);
  assert.equal(comp.items[2].clip.track, 1);
});

test('wrap inserts compound at the first selected clip position and leaves others untouched', () => {
  const state = createState(baseClips());
  const res = wrapOk(state, ['a1', 'v3']);
  assert.deepEqual(res.state.clips.map((c) => c.id), ['v1', 'v2', res.compoundId]);
  assert.equal(res.state.clips[0], state.clips[0]);
  assert.equal(res.state.clips[1], state.clips[1]);
  assert.equal(res.clip.start, 10);
  assert.equal(res.clip.end, 130);
  assert.equal(res.compound.baseTrack, 0);
  assert.deepEqual(res.compound.items.map((it) => it.trackOffset), [1, 0]);
});

test('wrap defaults compound name and accepts custom names', () => {
  const state = createState(baseClips());
  const first = wrapOk(state, ['v1', 'v2']);
  assert.equal(first.compound.name, 'Compound 1');
  const second = wrapOk(first.state, ['v3', 'a1']);
  assert.equal(second.compound.name, 'Compound 2');
  const named = wrapOk(createState(baseClips()), ['v1', 'v2'], { name: '  My Cut  ' });
  assert.equal(named.compound.name, 'My Cut');
});

test('wrap supports string tracks and restores them', () => {
  const clips = [
    { id: 's1', track: 'V1', start: 0, end: 10 },
    { id: 's2', track: 'V2', start: 20, end: 30 },
  ];
  const state = createState(clips);
  const res = wrapOk(state, ['s1', 's2']);
  assert.equal(res.compound.baseTrack, 'V1');
  assert.deepEqual(res.compound.items.map((it) => it.trackOffset), [0, 0]);
  const unwrapped = unwrapCompound(res.state, res.compoundId);
  assert.equal(unwrapped.ok, true);
  assert.deepEqual(unwrapped.state.clips, clips);
});

test('wrap then unwrap round-trips to the exact original clips and state', () => {
  const clips = baseClips();
  const state = createState(clips, { maxDepth: 4 });
  const wrapped = wrapOk(state, ['a1', 'v1', 'v2'], { name: 'Roundtrip' });
  const unwrapped = unwrapCompound(wrapped.state, wrapped.compoundId);
  assert.equal(unwrapped.ok, true);
  assert.deepEqual(unwrapped.state.clips, clips);
  assert.deepEqual(unwrapped.state.compounds, {});
  assert.deepEqual(unwrapped.state, state);
  assert.deepEqual(unwrapped.restored.map((c) => c.id), ['v1', 'v2', 'a1']);
});

test('wrap/unwrap preserves original array order even for non-contiguous selection', () => {
  const clips = baseClips();
  const state = createState(clips);
  const wrapped = wrapOk(state, ['v1', 'v3']);
  assert.deepEqual(wrapped.state.clips.map((c) => c.id), [wrapped.compoundId, 'v2', 'a1']);
  const unwrapped = unwrapCompound(wrapped.state, wrapped.compoundId);
  assert.deepEqual(unwrapped.state.clips.map((c) => c.id), clips.map((c) => c.id));
  assert.deepEqual(unwrapped.state.clips, clips);
});

test('wrap and unwrap do not mutate inputs', () => {
  const clips = baseClips();
  const state = createState(clips);
  const snapshot = JSON.parse(JSON.stringify(state));
  const wrapped = wrapOk(state, ['v1', 'v2']);
  assert.deepEqual(state, snapshot);
  const wrappedSnapshot = JSON.parse(JSON.stringify(wrapped.state));
  unwrapCompound(wrapped.state, wrapped.compoundId);
  assert.deepEqual(wrapped.state, wrappedSnapshot);
});

test('nested wrap increments depth and unwrap outer only one level', () => {
  const state = createState(baseClips(), { maxDepth: 4 });
  const inner = wrapOk(state, ['v1', 'v2'], { name: 'Inner' });
  assert.equal(inner.compound.depth, 1);
  const outer = wrapOk(inner.state, [inner.compoundId, 'a1'], { name: 'Outer' });
  assert.equal(outer.compound.depth, 2);
  assert.equal(outer.clip.depth, 2);
  assert.equal(outer.state.compounds[inner.compoundId].depth, 1);
  assert.deepEqual(outer.compound.items.map((it) => it.clipId), [inner.compoundId, 'a1']);
  assert.equal(outer.compound.items[0].clip.kind, 'compound');

  const unwrappedOuter = unwrapCompound(outer.state, outer.compoundId);
  assert.equal(unwrappedOuter.ok, true);
  assert.deepEqual(unwrappedOuter.state.clips.map((c) => c.id), [inner.compoundId, 'a1', 'v3']);
  assert.equal(unwrappedOuter.state.clips[0].kind, 'compound');
  assert.ok(unwrappedOuter.state.compounds[inner.compoundId]);
  assert.equal(unwrappedOuter.state.compounds[outer.compoundId], undefined);

  const unwrappedInner = unwrapCompound(unwrappedOuter.state, inner.compoundId);
  assert.equal(unwrappedInner.ok, true);
  assert.deepEqual(unwrappedInner.state.clips, baseClips());
  assert.deepEqual(unwrappedInner.state.compounds, {});
});

test('depth limit rejects wrapping beyond maxDepth', () => {
  const state = createState(baseClips(), { maxDepth: 2 });
  const d1 = wrapOk(state, ['v1', 'v2']);
  const d2 = wrapOk(d1.state, [d1.compoundId, 'a1']);
  assert.equal(d2.compound.depth, 2);
  const res = wrapSelection(d2.state, [d2.compoundId, 'v3']);
  assert.equal(res.ok, false);
  assert.equal(res.reason.code, REASON_CODES.DEPTH_LIMIT);
  assert.equal(res.reason.depth, 3);
  assert.equal(res.reason.maxDepth, 2);
});

test('unwrap rejects non-compound or missing clip ids', () => {
  const state = createState(baseClips());
  const missing = unwrapCompound(state, 'nope');
  assert.equal(missing.ok, false);
  assert.equal(missing.reason.code, REASON_CODES.NOT_FOUND);
  const plain = unwrapCompound(state, 'v1');
  assert.equal(plain.ok, false);
  assert.equal(plain.reason.code, REASON_CODES.NOT_COMPOUND);
});

test('preview does not change state, commit applies, cancel restores same object', () => {
  const state = createState(baseClips());
  const preview = previewWrap(state, ['v1', 'v2'], { name: 'Preview' });
  assert.equal(preview.ok, true);
  assert.equal(preview.preview.baseState, state);
  assert.equal(state.clips.length, 4);
  assert.equal(state.compounds['cmp-1'], undefined);

  const cancelled = cancelWrap(preview);
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.state, state);
  assert.equal(cancelled.cancelled, true);

  const committed = commitWrap(preview);
  assert.equal(committed.ok, true);
  assert.equal(committed.state, preview.preview.nextState);
  assert.equal(committed.changed, true);
  assert.equal(committed.state.clips.length, 3);
  assert.equal(committed.state.compounds['cmp-1'].name, 'Preview');

  const again = commitWrap(preview);
  assert.equal(again.state, committed.state);
  assert.equal(again.changed, true);
});

test('preview rejects invalid selection and commit rejects invalid preview', () => {
  const state = createState(baseClips());
  const preview = previewWrap(state, ['v1']);
  assert.equal(preview.ok, false);
  assert.equal(preview.reason.code, REASON_CODES.SINGLE_CLIP);
  const bad = commitWrap(preview);
  assert.equal(bad.ok, false);
  assert.equal(bad.reason.code, REASON_CODES.INVALID_PREVIEW);
  const badCancel = cancelWrap({});
  assert.equal(badCancel.ok, false);
  assert.equal(badCancel.reason.code, REASON_CODES.INVALID_PREVIEW);
});

test('enter/exit stack builds depth path and no-op transitions return same state', () => {
  const state = createState(baseClips(), { maxDepth: 4 });
  const inner = wrapOk(state, ['v1', 'v2'], { name: 'Inner' });
  const outer = wrapOk(inner.state, [inner.compoundId, 'a1'], { name: 'Outer' });

  const rootPath = getEditPath(outer.state);
  assert.equal(rootPath.atRoot, true);
  assert.equal(rootPath.depth, 0);
  assert.equal(rootPath.breadcrumb, 'Timeline');

  const enterOuter = enterCompound(outer.state, outer.compoundId);
  assert.equal(enterOuter.ok, true);
  assert.equal(enterOuter.changed, true);
  assert.deepEqual(enterOuter.state.editStack, [outer.compoundId]);
  const path1 = getEditPath(enterOuter.state);
  assert.equal(path1.depth, 1);
  assert.equal(path1.depthLabel, '1/4');
  assert.equal(path1.path[0].name, 'Outer');
  assert.equal(path1.path[0].label, '1/4 Outer');
  assert.equal(path1.breadcrumb, 'Timeline / Outer');

  const sameTop = enterCompound(enterOuter.state, outer.compoundId);
  assert.equal(sameTop.ok, true);
  assert.equal(sameTop.changed, false);
  assert.equal(sameTop.state, enterOuter.state);

  const enterInner = enterCompound(enterOuter.state, inner.compoundId);
  assert.equal(enterInner.ok, true);
  const path2 = getEditPath(enterInner.state);
  assert.equal(path2.depth, 2);
  assert.deepEqual(path2.path.map((p) => p.name), ['Outer', 'Inner']);
  assert.equal(path2.breadcrumb, 'Timeline / Outer / Inner');

  const exit1 = exitCompound(enterInner.state);
  assert.equal(exit1.ok, true);
  assert.deepEqual(exit1.state.editStack, [outer.compoundId]);
  const exit2 = exitCompound(exit1.state);
  assert.equal(exit2.state.editStack.length, 0);
  const exitRoot = exitCompound(exit2.state);
  assert.equal(exitRoot.ok, true);
  assert.equal(exitRoot.changed, false);
  assert.equal(exitRoot.state, exit2.state);
});

test('enterCompound rejects unknown, non-timeline, and non-child compounds', () => {
  const state = createState(baseClips());
  const inner = wrapOk(state, ['v1', 'v2']);
  const outer = wrapOk(inner.state, [inner.compoundId, 'a1']);

  const unknown = enterCompound(outer.state, 'cmp-99');
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason.code, REASON_CODES.NOT_FOUND);

  // Remove outer from timeline to make it orphaned in the registry.
  const orphanState = { ...outer.state, clips: outer.state.clips.filter((c) => c.id !== outer.compoundId) };
  const orphan = enterCompound(orphanState, outer.compoundId);
  assert.equal(orphan.ok, false);
  assert.equal(orphan.reason.code, REASON_CODES.NOT_ON_TIMELINE);

  // At root, inner is inside outer and not on the timeline.
  const rootInner = enterCompound(outer.state, inner.compoundId);
  assert.equal(rootInner.ok, false);
  assert.equal(rootInner.reason.code, REASON_CODES.NOT_ON_TIMELINE);

  // From outer, a top-level compound that is not its child is rejected.
  const two = wrapOk(createState(baseClips()), ['v1', 'v2']);
  const renamedId = 'cmp-9';
  const siblingState = {
    ...outer.state,
    clips: [
      ...outer.state.clips,
      { ...two.state.clips.find((c) => c.id === two.compoundId), id: renamedId, compoundId: renamedId },
    ],
    compounds: {
      ...outer.state.compounds,
      [renamedId]: { ...two.state.compounds[two.compoundId], id: renamedId },
    },
  };
  const parent = enterCompound(siblingState, outer.compoundId).state;
  const sibling = enterCompound(parent, renamedId);
  assert.equal(sibling.ok, false);
  assert.equal(sibling.reason.code, REASON_CODES.NOT_CHILD_COMPOUND);
});

test('cycle in compound graph is detected and rejected', () => {
  const state = createState(baseClips());
  const inner = wrapOk(state, ['v1', 'v2']);
  const outer = wrapOk(inner.state, [inner.compoundId, 'a1']);
  const cyclic = {
    ...outer.state,
    compounds: {
      ...outer.state.compounds,
      [inner.compoundId]: {
        ...outer.state.compounds[inner.compoundId],
        items: outer.state.compounds[inner.compoundId].items.map((it, i) =>
          i === 0 ? { ...it, clip: { ...it.clip, kind: 'compound', compoundId: outer.compoundId, depth: 2 } } : it,
        ),
      },
    },
  };
  const cycle = detectCycle(cyclic.compounds);
  assert.deepEqual(cycle, [inner.compoundId, outer.compoundId, inner.compoundId]);
  assert.equal(detectCycle(outer.state.compounds), null);

  const entered = enterCompound(cyclic, outer.compoundId);
  assert.equal(entered.ok, false);
  assert.equal(entered.reason.code, REASON_CODES.CIRCULAR_REFERENCE);

  const wrapped = wrapSelection(cyclic, ['v3', 'a1']);
  assert.equal(wrapped.ok, false);
  assert.equal(wrapped.reason.code, REASON_CODES.CIRCULAR_REFERENCE);
});

test('enter rejects re-entering a compound already in the stack', () => {
  const state = createState(baseClips(), { maxDepth: 4 });
  const inner = wrapOk(state, ['v1', 'v2']);
  const outer = wrapOk(inner.state, [inner.compoundId, 'a1']);
  const s1 = enterCompound(outer.state, outer.compoundId).state;
  const s2 = enterCompound(s1, inner.compoundId).state;
  const res = enterCompound(s2, outer.compoundId);
  assert.equal(res.ok, false);
  assert.equal(res.reason.code, REASON_CODES.CIRCULAR_REFERENCE);
});

test('boundary frames: NaN, non-integer, inverted, negative, out-of-range', () => {
  const cases = [
    { id: 'x1', track: 0, start: Number.NaN, end: 10 },
    { id: 'x2', track: 0, start: 0, end: Number.NaN },
    { id: 'x3', track: 0, start: 0.5, end: 10 },
    { id: 'x4', track: 0, start: 10, end: 10 },
    { id: 'x5', track: 0, start: 20, end: 10 },
    { id: 'x6', track: 0, start: -1, end: 10 },
  ];
  for (const bad of cases) {
    const state = createState([baseClips()[0], bad]);
    const res = wrapSelection(state, ['v1', bad.id]);
    assert.equal(res.ok, false, bad.id);
    assert.equal(res.reason.code, REASON_CODES.INVALID_FRAME, bad.id);
  }
});

test('bounds reject clips or wrap range outside timeline bounds', () => {
  const state = createState(baseClips(), { bounds: { start: 0, end: 100 } });
  const res = wrapSelection(state, ['v3', 'v1']);
  assert.equal(res.ok, false);
  assert.equal(res.reason.code, REASON_CODES.OUT_OF_RANGE);

  const okState = createState(baseClips(), { bounds: { start: 0, end: 130 } });
  assert.equal(wrapSelection(okState, ['v3', 'v1']).ok, true);
});

test('invalid clip fields (id, track, sequenceId) are rejected', () => {
  const badTrack = createState([baseClips()[0], { id: 'b', track: -2, start: 0, end: 10 }]);
  assert.equal(wrapSelection(badTrack, ['v1', 'b']).reason.code, REASON_CODES.INVALID_CLIP);
  const badSeq = createState([baseClips()[0], { id: 'b', track: 0, start: 0, end: 10, sequenceId: 5 }]);
  assert.equal(wrapSelection(badSeq, ['v1', 'b']).reason.code, REASON_CODES.INVALID_CLIP);
  const badId = createState([baseClips()[0], { id: '', track: 0, start: 0, end: 10 }]);
  assert.equal(wrapSelection(badId, ['v1', '']).reason.code, REASON_CODES.INVALID_SELECTION);
});

test('serialize/deserialize round-trips flat and nested state including editStack', () => {
  const state = createState(baseClips(), { maxDepth: 4, bounds: { start: 0, end: 200 } });
  const inner = wrapOk(state, ['v1', 'v2'], { name: 'Inner' });
  const outer = wrapOk(inner.state, [inner.compoundId, 'a1'], { name: 'Outer' });
  const entered = enterCompound(outer.state, outer.compoundId).state;
  const enteredInner = enterCompound(entered, inner.compoundId).state;

  const json = serializeState(enteredInner);
  assert.equal(typeof json, 'string');
  const restored = deserializeState(json);
  assert.equal(restored.ok, true, JSON.stringify(restored.reason));
  assert.deepEqual(restored.state, enteredInner);
  assert.equal(validateState(restored.state).ok, true);

  // Round-trip after unwrapping outer then inner still works.
  const unwrapped = unwrapCompound(restored.state, outer.compoundId);
  const back = deserializeState(serializeState(unwrapped.state));
  assert.equal(back.ok, true);
  assert.deepEqual(back.state.clips.map((c) => c.id), [inner.compoundId, 'a1', 'v3']);
  const innerBack = unwrapCompound(back.state, inner.compoundId);
  assert.deepEqual(innerBack.state.clips, baseClips());
});

test('deserialize accepts object input and rejects malformed inputs', () => {
  const state = createState(baseClips());
  const fromObject = deserializeState(JSON.parse(JSON.stringify(state)));
  assert.equal(fromObject.ok, true);
  assert.deepEqual(fromObject.state, state);

  const badInputs = [
    '{not json',
    null,
    [],
    {},
    { ...state, version: 99 },
    { ...state, clips: 'nope' },
    { ...state, compounds: [] },
    { ...state, editStack: 'x' },
    { ...state, maxDepth: 0 },
    { ...state, nextId: 0 },
    { ...state, bounds: { start: 10, end: 5 } },
    { ...state, clips: [{ id: 'a', track: 0, start: 0, end: 1 }, { id: 'a', track: 0, start: 2, end: 3 }] },
    { ...state, clips: [{ id: 'a', track: 0, start: Number.NaN, end: 1 }, { id: 'b', track: 0, start: 2, end: 3 }] },
    { ...state, clips: [{ id: 'c', kind: 'compound', compoundId: 'cmp-1', track: 0, start: 0, end: 1 }] },
  ];
  for (const bad of badInputs) {
    const res = deserializeState(bad);
    assert.equal(res.ok, false, JSON.stringify(bad));
    assert.ok(res.reason.code, JSON.stringify(bad));
  }
});

test('deserialize rejects corrupted compounds (missing items, bad offsets, depth, cycle)', () => {
  const state = createState(baseClips());
  const wrapped = wrapOk(state, ['v1', 'v2']);
  const comp = wrapped.state.compounds[wrapped.compoundId];
  const badCompounds = [
    { ...wrapped.state, compounds: { [wrapped.compoundId]: { ...comp, items: [] } } },
    { ...wrapped.state, compounds: { [wrapped.compoundId]: { ...comp, depth: 99 } } },
    { ...wrapped.state, compounds: { [wrapped.compoundId]: { ...comp, items: [{ ...comp.items[0], offset: -1 }, comp.items[1]] } } },
    { ...wrapped.state, compounds: { [wrapped.compoundId]: { ...comp, items: [{ ...comp.items[0], clipId: 'other' }, comp.items[1]] } } },
  ];
  for (const bad of badCompounds) {
    const res = deserializeState(bad);
    assert.equal(res.ok, false);
    assert.ok(res.reason.code);
  }

  const inner = wrapOk(createState(baseClips()), ['v1', 'v2']);
  const outer = wrapOk(inner.state, [inner.compoundId, 'a1']);
  const cyclic = {
    ...outer.state,
    editStack: [],
    compounds: {
      ...outer.state.compounds,
      [inner.compoundId]: {
        ...outer.state.compounds[inner.compoundId],
        items: outer.state.compounds[inner.compoundId].items.map((it, i) =>
          i === 0 ? { ...it, clip: { ...it.clip, kind: 'compound', compoundId: outer.compoundId, depth: 2 } } : it,
        ),
      },
    },
  };
  const res = deserializeState(JSON.stringify(cyclic));
  assert.equal(res.ok, false);
  assert.equal(res.reason.code, REASON_CODES.CIRCULAR_REFERENCE);
});

test('deserialize rejects invalid editStack paths', () => {
  const state = createState(baseClips());
  const inner = wrapOk(state, ['v1', 'v2']);
  const outer = wrapOk(inner.state, [inner.compoundId, 'a1']);
  const orphanStack = deserializeState({ ...outer.state, editStack: [inner.compoundId] });
  assert.equal(orphanStack.ok, false);
  const unknownStack = deserializeState({ ...outer.state, editStack: ['cmp-99'] });
  assert.equal(unknownStack.ok, false);
  const duplicateStack = deserializeState({ ...outer.state, editStack: [outer.compoundId, outer.compoundId] });
  assert.equal(duplicateStack.ok, false);
  assert.equal(duplicateStack.reason.code, REASON_CODES.CIRCULAR_REFERENCE);
});

test('validateState catches shape and reference errors', () => {
  assert.equal(validateState(null).ok, false);
  assert.equal(validateState(createState(baseClips())).ok, true);
  const wrapped = wrapOk(createState(baseClips()), ['v1', 'v2']);
  assert.equal(validateState(wrapped.state).ok, true);
  const broken = { ...wrapped.state, compounds: {} };
  assert.equal(validateState(broken).ok, false);
});

test('AI/API style sequence: preview, commit, enter, serialize, unwrap', () => {
  let state = createState(baseClips(), { maxDepth: 3 });
  const preview = previewWrap(state, { selectedIds: ['v1', 'v2', 'a1'] }, { name: 'Hook' });
  assert.equal(preview.ok, true);
  state = commitWrap(preview).state;
  const cid = preview.preview.compoundId;
  state = enterCompound(state, cid).state;
  assert.equal(getEditPath(state).depth, 1);
  state = exitCompound(state).state;
  const json = serializeState(state);
  const loaded = deserializeState(json);
  assert.equal(loaded.ok, true);
  const unwrapped = unwrapCompound(loaded.state, cid);
  assert.equal(unwrapped.ok, true);
  assert.deepEqual(unwrapped.state.clips, baseClips());
});
