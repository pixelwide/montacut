import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KINDS, MODES, normalizeRect, normalizeRegion, createRegion, updateRegion,
  addKeyframe, updateKeyframe, removeKeyframe, interpolateRect,
  splitRegion, mergeRegions, resizeRegion, mergeOverlapping,
  createState, select, beginEdit, preview, commit, cancel, resolveStateRegions,
  setStrength, setKindEnabled, activeRegionsAt,
  serialize, deserialize, serializeState, deserializeState,
} from '../src/modules/privacy-blur-track-ui.mjs';

const approx = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);
const approxRect = (r, e) => {
  approx(r.x, e.x); approx(r.y, e.y); approx(r.w, e.w); approx(r.h, e.h);
};

function region(over = {}) {
  return createRegion({
    id: 'r1', kind: 'face', label: '얼굴', startFrame: 10, endFrame: 30,
    mode: 'blur', strength: 0.5, enabled: true,
    keyframes: [
      { frame: 10, x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
      { frame: 30, x: 0.5, y: 0.5, w: 0.2, h: 0.2 },
    ],
    ...over,
  });
}

test('constants expose allowed kinds and modes', () => {
  assert.deepEqual([...KINDS], ['face', 'plate', 'custom']);
  assert.deepEqual([...MODES], ['blur', 'mosaic']);
});

test('normalizeRect clamps coordinates into 0..1', () => {
  assert.deepEqual(normalizeRect({ x: -0.5, y: -1, w: 0.25, h: 0.5 }), { x: 0, y: 0, w: 0.25, h: 0.5 });
  assert.deepEqual(normalizeRect({ x: 0.8, y: 0.9, w: 0.5, h: 0.5 }), { x: 0.8, y: 0.9, w: 0.2, h: 0.1 });
  assert.deepEqual(normalizeRect({ x: 0, y: 0, w: 3, h: 4 }), { x: 0, y: 0, w: 1, h: 1 });
});

test('normalizeRect rejects NaN, non-finite, and empty rects', () => {
  assert.throws(() => normalizeRect({ x: NaN, y: 0, w: 0.1, h: 0.1 }), TypeError);
  assert.throws(() => normalizeRect({ x: 0, y: Infinity, w: 0.1, h: 0.1 }), TypeError);
  assert.throws(() => normalizeRect({ x: 0, y: 0, w: 0, h: 0.1 }), RangeError);
  assert.throws(() => normalizeRect({ x: 0, y: 0, w: -0.2, h: 0.1 }), RangeError);
  assert.throws(() => normalizeRect({ x: 1, y: 0, w: 0.1, h: 0.1 }), RangeError);
  assert.throws(() => normalizeRect(null), TypeError);
});

test('createRegion normalizes defaults and clamps strength', () => {
  const r = createRegion({
    id: 'p1', kind: 'plate', startFrame: 0, endFrame: 5,
    strength: 9, keyframes: [{ frame: 0, x: 0.2, y: 0.2, w: 0.1, h: 0.1 }],
  });
  assert.equal(r.mode, 'blur');
  assert.equal(r.label, '');
  assert.equal(r.enabled, true);
  assert.equal(r.strength, 1);
});

test('createRegion rejects invalid kinds, modes, ranges, and NaN strength', () => {
  const base = { id: 'x', kind: 'face', startFrame: 0, endFrame: 1, keyframes: [] };
  assert.throws(() => createRegion({ ...base, kind: 'eye' }), RangeError);
  assert.throws(() => createRegion({ ...base, mode: 'pixel' }), RangeError);
  assert.throws(() => createRegion({ ...base, startFrame: 5, endFrame: 2 }), RangeError);
  assert.throws(() => createRegion({ ...base, startFrame: -1 }), RangeError);
  assert.throws(() => createRegion({ ...base, endFrame: 1.5 }), RangeError);
  assert.throws(() => createRegion({ ...base, strength: NaN }), TypeError);
  assert.throws(() => createRegion({ ...base, id: '' }), TypeError);
  assert.throws(() => createRegion({ ...base, enabled: 'yes' }), TypeError);
  assert.throws(() => createRegion({ ...base, keyframes: 'nope' }), TypeError);
});

test('duplicate keyframe frames are replaced on creation (last wins)', () => {
  const r = region({
    keyframes: [
      { frame: 10, x: 0.1, y: 0.1, w: 0.1, h: 0.1 },
      { frame: 10, x: 0.2, y: 0.2, w: 0.1, h: 0.1 },
      { frame: 5, x: 0.3, y: 0.3, w: 0.1, h: 0.1 },
    ],
  });
  assert.deepEqual(r.keyframes.map((k) => k.frame), [5, 10]);
  assert.equal(r.keyframes[1].x, 0.2);
});

test('interpolateRect returns exact keyframe rects', () => {
  const r = region();
  approxRect(interpolateRect(r, 10), { x: 0.1, y: 0.1, w: 0.2, h: 0.2 });
  approxRect(interpolateRect(r, 30), { x: 0.5, y: 0.5, w: 0.2, h: 0.2 });
});

test('interpolateRect linearly interpolates between keyframes', () => {
  const r = region();
  approxRect(interpolateRect(r, 20), { x: 0.3, y: 0.3, w: 0.2, h: 0.2 });
  approxRect(interpolateRect(r, 15), { x: 0.2, y: 0.2, w: 0.2, h: 0.2 });
});

test('interpolateRect returns null outside segment and when disabled', () => {
  const r = region();
  assert.equal(interpolateRect(r, 9), null);
  assert.equal(interpolateRect(r, 31), null);
  assert.equal(interpolateRect({ ...r, enabled: false }, 20), null);
  assert.equal(interpolateRect(region({ keyframes: [] }), 20), null);
});

test('interpolateRect holds nearest keyframe before first / after last keyframe', () => {
  const r = region({
    keyframes: [
      { frame: 15, x: 0.2, y: 0.2, w: 0.1, h: 0.1 },
      { frame: 20, x: 0.4, y: 0.4, w: 0.1, h: 0.1 },
    ],
  });
  approxRect(interpolateRect(r, 10), { x: 0.2, y: 0.2, w: 0.1, h: 0.1 });
  approxRect(interpolateRect(r, 30), { x: 0.4, y: 0.4, w: 0.1, h: 0.1 });
});

test('interpolateRect rejects non-integer frames', () => {
  assert.throws(() => interpolateRect(region(), 12.5), RangeError);
  assert.throws(() => interpolateRect(region(), -1), RangeError);
});

test('addKeyframe inserts sorted and replaces duplicate frame', () => {
  let r = region();
  r = addKeyframe(r, 20, { x: 0.3, y: 0.3, w: 0.2, h: 0.2 });
  assert.deepEqual(r.keyframes.map((k) => k.frame), [10, 20, 30]);
  const replaced = updateKeyframe(r, 20, { x: 0.35, y: 0.35, w: 0.2, h: 0.2 });
  assert.equal(replaced.keyframes.length, 3);
  assert.equal(replaced.keyframes.find((k) => k.frame === 20).x, 0.35);
});

test('addKeyframe returns same object when identical keyframe exists', () => {
  const r = region();
  assert.equal(addKeyframe(r, 10, { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }), r);
});

test('addKeyframe clamps rect and rejects bad frame', () => {
  const r = addKeyframe(region(), 20, { x: -1, y: 0.9, w: 0.5, h: 0.5 });
  const kf = r.keyframes.find((k) => k.frame === 20);
  assert.deepEqual(kf, { frame: 20, x: 0, y: 0.9, w: 0.5, h: 0.1 });
  assert.throws(() => addKeyframe(region(), -2, { x: 0, y: 0, w: 0.1, h: 0.1 }), RangeError);
});

test('removeKeyframe deletes existing and rejects missing', () => {
  const r = removeKeyframe(region(), 30);
  assert.deepEqual(r.keyframes.map((k) => k.frame), [10]);
  assert.throws(() => removeKeyframe(region(), 15), RangeError);
});

test('splitRegion splits segment and preserves interpolation at boundary', () => {
  const r = region();
  const [left, right] = splitRegion(r, 19);
  assert.equal(left.startFrame, 10);
  assert.equal(left.endFrame, 19);
  assert.equal(right.startFrame, 20);
  assert.equal(right.endFrame, 30);
  assert.equal(right.id, 'r1-split-20');
  approxRect(interpolateRect(left, 19), { x: 0.28, y: 0.28, w: 0.2, h: 0.2 });
  approxRect(interpolateRect(right, 20), { x: 0.3, y: 0.3, w: 0.2, h: 0.2 });
});

test('splitRegion copies keyframes to correct side and rejects bad split frames', () => {
  const r = region();
  const [left, right] = splitRegion(r, 20);
  assert.deepEqual(left.keyframes.map((k) => k.frame), [10, 20]);
  assert.deepEqual(right.keyframes.map((k) => k.frame), [21, 30]);
  assert.throws(() => splitRegion(r, 9), RangeError);
  assert.throws(() => splitRegion(r, 30), RangeError);
  assert.throws(() => splitRegion(r, 20.5), RangeError);
});

test('mergeRegions merges overlapping/adjacent same-kind segments', () => {
  const [a, b] = splitRegion(region(), 19);
  const m = mergeRegions(a, b);
  assert.equal(m.id, 'r1');
  assert.equal(m.startFrame, 10);
  assert.equal(m.endFrame, 30);
  assert.deepEqual(m.keyframes.map((k) => k.frame), [10, 19, 20, 30]);
  const c = region({ id: 'c', startFrame: 31, endFrame: 40 });
  assert.equal(mergeRegions(region(), c).endFrame, 40);
});

test('mergeRegions rejects different kinds and disjoint ranges', () => {
  const face = region();
  const plate = region({ id: 'p', kind: 'plate' });
  assert.throws(() => mergeRegions(face, plate), RangeError);
  const far = region({ id: 'f', startFrame: 50, endFrame: 60 });
  assert.throws(() => mergeRegions(face, far), RangeError);
});

test('mergeRegions later segment wins on duplicate keyframe frame', () => {
  const a = region({ id: 'a', startFrame: 0, endFrame: 10, keyframes: [{ frame: 5, x: 0.1, y: 0.1, w: 0.1, h: 0.1 }] });
  const b = region({ id: 'b', startFrame: 5, endFrame: 15, keyframes: [{ frame: 5, x: 0.4, y: 0.4, w: 0.1, h: 0.1 }] });
  const m = mergeRegions(a, b);
  assert.equal(m.keyframes.length, 1);
  assert.equal(m.keyframes[0].x, 0.4);
});

test('resizeRegion extends and shrinks while keeping interpolation', () => {
  const r = region();
  const extended = resizeRegion(r, { startFrame: 0, endFrame: 40 });
  approxRect(interpolateRect(extended, 0), { x: 0.1, y: 0.1, w: 0.2, h: 0.2 });
  approxRect(interpolateRect(extended, 40), { x: 0.5, y: 0.5, w: 0.2, h: 0.2 });
  const shrunk = resizeRegion(r, { startFrame: 20, endFrame: 25 });
  assert.deepEqual(shrunk.keyframes.map((k) => k.frame), [20]);
  approxRect(interpolateRect(shrunk, 20), { x: 0.3, y: 0.3, w: 0.2, h: 0.2 });
  approxRect(interpolateRect(shrunk, 25), { x: 0.3, y: 0.3, w: 0.2, h: 0.2 });
});

test('resizeRegion returns same object for unchanged range and rejects inverted range', () => {
  const r = region();
  assert.equal(resizeRegion(r, { startFrame: 10, endFrame: 30 }), r);
  assert.throws(() => resizeRegion(r, { startFrame: 20, endFrame: 10 }), RangeError);
  assert.throws(() => resizeRegion(r, { startFrame: -1, endFrame: 10 }), RangeError);
});

test('mergeOverlapping merges same-kind overlapping segments only', () => {
  const [a, b] = splitRegion(region(), 19);
  const face2 = region({ id: 'r2', kind: 'face', startFrame: 5, endFrame: 12 });
  const plate = region({ id: 'p1', kind: 'plate', startFrame: 10, endFrame: 30 });
  const merged = mergeOverlapping([a, plate, b, face2]);
  assert.equal(merged.length, 2);
  const face = merged.find((r) => r.kind === 'face');
  assert.equal(face.startFrame, 5);
  assert.equal(face.endFrame, 30);
  assert.equal(merged.find((r) => r.kind === 'plate').id, 'p1');
});

test('mergeOverlapping returns same array when nothing overlaps', () => {
  const list = [region(), region({ id: 'p', kind: 'plate', startFrame: 10, endFrame: 30 })];
  assert.equal(mergeOverlapping(list), list);
});

test('createState rejects duplicate ids', () => {
  const r = region();
  assert.throws(() => createState([r, { ...r }]), RangeError);
});

test('select updates selection, dedupes, and returns same state on no change', () => {
  const s = createState([region(), region({ id: 'r2', kind: 'plate' })]);
  const s1 = select(s, 'r1');
  assert.deepEqual(s1.selectedIds, ['r1']);
  assert.equal(select(s1, 'r1'), s1);
  assert.deepEqual(select(s1, ['r2', 'r2']).selectedIds, ['r2']);
  assert.throws(() => select(s, 'missing'), RangeError);
});

test('edit preview commit applies draft and clears it', () => {
  const s = createState([region()]);
  const s1 = beginEdit(select(s, 'r1'));
  assert.equal(s1.draft.id, 'r1');
  const s2 = preview(s1, { strength: 0.9, mode: 'mosaic' });
  assert.equal(s2.regions[0].strength, 0.5); // original untouched
  assert.equal(resolveStateRegions(s2)[0].strength, 0.9);
  const s3 = commit(s2);
  assert.equal(s3.draft, null);
  assert.equal(s3.regions[0].strength, 0.9);
  assert.equal(s3.regions[0].mode, 'mosaic');
});

test('cancel restores previous state and is a no-op without draft', () => {
  const s = createState([region()]);
  const editing = preview(beginEdit(select(s, 'r1')), { strength: 0.1 });
  const cancelled = cancel(editing);
  assert.equal(cancelled.draft, null);
  assert.deepEqual(cancelled.regions, s.regions);
  assert.equal(cancel(cancelled), cancelled);
});

test('beginEdit and preview return same object when nothing changes', () => {
  const s = select(createState([region()]), 'r1');
  const editing = beginEdit(s);
  assert.equal(beginEdit(editing, 'r1'), editing);
  assert.equal(preview(editing, { strength: 0.5 }), editing);
});

test('preview validates patches and commit/cancel without draft are no-ops', () => {
  const s = createState([region()]);
  assert.equal(commit(s), s);
  assert.equal(cancel(s), s);
  const editing = beginEdit(select(s, 'r1'));
  assert.throws(() => preview(editing, { startFrame: 40, endFrame: 10 }), RangeError);
  assert.throws(() => preview(editing, { strength: NaN }), TypeError);
  assert.throws(() => preview(s, { strength: 0.2 }), Error);
});

test('selection change clears active draft', () => {
  const s = select(createState([region(), region({ id: 'r2', kind: 'plate' })]), 'r1');
  const editing = beginEdit(s);
  const changed = select(editing, 'r2');
  assert.equal(changed.draft, null);
  assert.deepEqual(changed.selectedIds, ['r2']);
});

test('setStrength applies to selection and returns same state when unchanged', () => {
  const s = select(createState([region(), region({ id: 'r2', kind: 'plate' })]), ['r1', 'r2']);
  const s1 = setStrength(s, 0.8);
  assert.equal(s1.regions[0].strength, 0.8);
  assert.equal(s1.regions[1].strength, 0.8);
  assert.equal(setStrength(s1, 0.8), s1);
  const s2 = setStrength(s1, 2);
  assert.equal(s2.regions[0].strength, 1);
  assert.throws(() => setStrength(s, NaN), TypeError);
  assert.throws(() => setStrength(s, 0.5, ['missing']), RangeError);
});

test('setStrength with empty selection is a no-op', () => {
  const s = createState([region()]);
  assert.equal(setStrength(s, 0.9), s);
});

test('setStrength also updates matching active draft', () => {
  const s = select(createState([region()]), 'r1');
  const editing = beginEdit(s);
  const updated = setStrength(editing, 0.2);
  assert.equal(updated.draft.region.strength, 0.2);
  assert.equal(updated.regions[0].strength, 0.2);
});

test('setKindEnabled toggles by kind and returns same state when unchanged', () => {
  const s = createState([
    region(),
    region({ id: 'r2', kind: 'face' }),
    region({ id: 'p1', kind: 'plate' }),
  ]);
  const off = setKindEnabled(s, 'face', false);
  assert.equal(off.regions.filter((r) => r.kind === 'face').every((r) => !r.enabled), true);
  assert.equal(off.regions.find((r) => r.id === 'p1').enabled, true);
  assert.equal(setKindEnabled(off, 'face', false), off);
  assert.throws(() => setKindEnabled(s, 'eye', true), RangeError);
  assert.throws(() => setKindEnabled(s, 'face', 1), TypeError);
});

test('activeRegionsAt returns active interpolated regions in order', () => {
  const s = createState([
    region(),
    region({ id: 'p1', kind: 'plate', startFrame: 15, endFrame: 25, mode: 'mosaic', strength: 0.7,
      keyframes: [{ frame: 15, x: 0.2, y: 0.3, w: 0.1, h: 0.1 }, { frame: 25, x: 0.4, y: 0.3, w: 0.1, h: 0.1 }] }),
    region({ id: 'c1', kind: 'custom', startFrame: 0, endFrame: 100, enabled: false }),
  ]);
  const at20 = activeRegionsAt(s, 20);
  assert.deepEqual(at20.map((a) => a.id), ['r1', 'p1']);
  approxRect(at20[0].rect, { x: 0.3, y: 0.3, w: 0.2, h: 0.2 });
  approxRect(at20[1].rect, { x: 0.3, y: 0.3, w: 0.1, h: 0.1 });
  assert.equal(at20[1].mode, 'mosaic');
  assert.deepEqual(activeRegionsAt(s, 5).map((a) => a.id), []);
  assert.throws(() => activeRegionsAt(s, 1.5), RangeError);
});

test('activeRegionsAt reflects preview draft via resolveStateRegions', () => {
  const s = beginEdit(select(createState([region()]), 'r1'));
  const edited = preview(s, { startFrame: 25, endFrame: 40 });
  assert.deepEqual(activeRegionsAt(edited, 20).map((a) => a.id), []);
  assert.deepEqual(activeRegionsAt(edited, 30).map((a) => a.id), ['r1']);
});

test('serialize/deserialize round-trips regions', () => {
  const regions = [region(), region({ id: 'p1', kind: 'plate', mode: 'mosaic', strength: 0.9 })];
  const json = serialize(regions);
  const back = deserialize(json);
  assert.deepEqual(back, regions);
  assert.deepEqual(deserialize(JSON.parse(json)), regions);
  assert.deepEqual(deserialize({ version: 1, regions }), regions);
});

test('deserialize rejects malformed and invalid payloads', () => {
  assert.throws(() => deserialize('{bad json'), SyntaxError);
  assert.throws(() => deserialize(null), TypeError);
  assert.throws(() => deserialize({ version: 2, regions: [] }), RangeError);
  assert.throws(() => deserialize({ version: 1, regions: 'x' }), TypeError);
  assert.throws(() => deserialize({ version: 1, regions: [{ id: 'a', kind: 'face' }] }), RangeError);
  assert.throws(() => deserialize({ version: 1, regions: [region(), region()] }), RangeError);
});

test('serializeState/deserializeState round-trips regions and selection', () => {
  const s = select(createState([region(), region({ id: 'p1', kind: 'plate' })]), ['r1', 'p1']);
  const back = deserializeState(serializeState(s));
  assert.deepEqual(back.regions, s.regions);
  assert.deepEqual(back.selectedIds, ['r1', 'p1']);
  assert.equal(back.draft, null);
});

test('deserializeState rejects unknown selected ids', () => {
  const json = JSON.stringify({ version: 1, regions: [region()], selectedIds: ['missing'] });
  assert.throws(() => deserializeState(json), RangeError);
  assert.throws(() => deserializeState({ version: 1, regions: [], selectedIds: 'r1' }), TypeError);
});

test('updateRegion rejects invalid patches and preserves id', () => {
  const r = region();
  const next = updateRegion(r, { id: 'other', label: 'new' });
  assert.equal(next.id, 'r1');
  assert.equal(next.label, 'new');
  assert.throws(() => updateRegion(r, { kind: 'eye' }), RangeError);
  assert.throws(() => updateRegion(r, { keyframes: [{ frame: 0, x: NaN, y: 0, w: 0.1, h: 0.1 }] }), TypeError);
});
