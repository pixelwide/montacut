import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESETS, createLayout, computeCellRects, getActiveCells, computeCrop,
  assignClip, clearCell, assignClips, setPreset, setStyle, setPipAspect,
  movePip, resizePip, getSnapTargets, snapPip,
  serializeLayout, deserializeLayout, applyOp,
} from '../src/modules/split-pip-layout-ui.mjs';
const CANVAS = { width: 1080, height: 1920 };
const base = (extra = {}) => createLayout({ canvas: CANVAS, style: { gap: 0, margin: 0 }, ...extra });
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`);
test('createLayout defaults, validation and canvas bounds', () => {
  const s = base();
  assert.equal(s.version, 1);
  assert.equal(s.preset, 'split-v');
  assert.deepEqual(Object.keys(PRESETS).sort(), [
    'grid-3', 'grid-4', 'pip-bl', 'pip-br', 'pip-tl', 'pip-tr', 'split-h', 'split-v',
  ]);
  assert.ok(s.pip.width > 0 && s.pip.height > 0);
  assert.throws(() => createLayout({ canvas: { width: 0, height: 100 } }), RangeError);
  assert.throws(() => createLayout({ canvas: { width: 100, height: -5 } }), RangeError);
  assert.throws(() => createLayout({ canvas: { width: 100, height: 100 }, preset: 'nope' }), RangeError);
  assert.throws(() => base({ style: { gap: -1 } }), RangeError);
  assert.throws(() => base({ pip: { x: 0, y: 0, width: 0, height: 10 } }), RangeError);
});
test('cell geometry per preset with margin, gap, border, radius', () => {
  const style = { margin: 20, gap: 10, borderWidth: 4, radius: 12 };
  const mk = (preset, extra) => createLayout({ canvas: { width: 1000, height: 500 }, preset, style, ...extra });
  let rects = computeCellRects(mk('split-v'));
  assert.equal(rects.length, 2);
  near(rects[0].x, 20); near(rects[0].width, (960 - 10) / 2); near(rects[1].x, 20 + 475 + 10);
  near(rects[0].content.x, 24); near(rects[0].content.width, 475 - 8);
  assert.equal(rects[0].radius, 12);

  rects = computeCellRects(mk('split-h'));
  near(rects[0].height, (460 - 10) / 2); near(rects[1].y, 20 + 225 + 10);

  rects = computeCellRects(mk('grid-3'));
  assert.equal(rects.length, 3);
  near(rects[0].width, (960 - 10) / 2);
  near(rects[1].x, 20 + 475 + 10); near(rects[2].y, 20 + 225 + 10);

  rects = computeCellRects(mk('grid-4'));
  assert.equal(rects.length, 4);
  assert.equal(rects[3].id, 'd');

  rects = computeCellRects(mk('pip-tl', { pip: { x: 50, y: 60, width: 200, height: 100 } }));
  assert.deepEqual(rects.map((r) => r.id), ['main', 'pip']);
  assert.deepEqual({ x: rects[1].x, y: rects[1].y, width: rects[1].width, height: rects[1].height },
    { x: 50, y: 60, width: 200, height: 100 });
  assert.throws(() => computeCellRects(mk('split-v', { style: { margin: 500, gap: 10 } })), RangeError);
  assert.throws(() => computeCellRects(mk('split-v', { style: { margin: 20, gap: 2000 } })), RangeError);
  assert.throws(() => computeCellRects(mk('split-v', { style: { margin: 20, borderWidth: 500 } })), RangeError);
});
test('crop cover/contain and invalid inputs', () => {
  const src = { width: 1000, height: 500 };
  const rect = { x: 10, y: 20, width: 300, height: 300 };
  const cover = computeCrop(src, rect, 'cover');
  near(cover.scale, 0.6);
  assert.deepEqual(cover.dest, rect);
  near(cover.source.width, 500); near(cover.source.height, 500);
  near(cover.source.x, 250); near(cover.source.y, 0);

  const contain = computeCrop(src, rect, 'contain');
  near(contain.scale, 0.3);
  assert.deepEqual(contain.source, { x: 0, y: 0, width: 1000, height: 500 });
  near(contain.dest.width, 300); near(contain.dest.height, 150); near(contain.dest.y, 20 + 75);

  assert.throws(() => computeCrop({ width: 0, height: 10 }, rect), RangeError);
  assert.throws(() => computeCrop(src, { x: 0, y: 0, width: -1, height: 10 }), RangeError);
  assert.throws(() => computeCrop(src, rect, 'fill'), RangeError);
});
test('cell clip assignment, replacement, clearing and clip-count edges', () => {
  let s = base({ preset: 'grid-4' });
  s = assignClip(s, 'a', 'clip-1');
  s = assignClip(s, 'b', 'clip-2');
  s = assignClip(s, 'a', 'clip-3');
  assert.equal(getActiveCells(s).find((c) => c.id === 'a').clipId, 'clip-3');
  assert.equal(getActiveCells(s).find((c) => c.id === 'c').clipId, null);
  s = clearCell(s, 'a');
  assert.equal(getActiveCells(s).find((c) => c.id === 'a').clipId, null);
  assert.throws(() => assignClip(s, 'zzz', 'x'), RangeError);
  assert.throws(() => assignClip(s, 'a', ''), TypeError);

  const sparse = assignClips(s, ['only-one']); // fewer clips than cells
  const cells = getActiveCells(sparse);
  assert.equal(cells.length, 4);
  assert.equal(cells[0].clipId, 'only-one');
  assert.equal(cells[1].clipId, null);
  assert.equal(cells[2].clipId, null);

  const split = assignClips(base({ preset: 'split-v' }), ['c1', 'c2', 'c3']); // more clips than cells
  assert.deepEqual(getActiveCells(split).map((c) => c.clipId), ['c1', 'c2']);
  assert.equal(split.assignments.c, undefined);
});
test('preset switch preserves assignments including inactive slots', () => {
  let s = assignClips(base({ preset: 'grid-4' }), ['c1', 'c2', 'c3', 'c4']);
  s = setPreset(s, 'split-v');
  assert.deepEqual(getActiveCells(s).map((c) => c.clipId), ['c1', 'c2']);
  assert.equal(s.assignments.c, 'c3');
  assert.equal(s.assignments.d, 'c4');
  s = setPreset(s, 'grid-4');
  assert.deepEqual(getActiveCells(s).map((c) => c.clipId), ['c1', 'c2', 'c3', 'c4']);
  s = setPreset(s, 'pip-br');
  assert.deepEqual(getActiveCells(s).map((c) => c.clipId), [null, null]);
});
test('PIP move/resize clamp, aspect lock and positive-size guard', () => {
  let s = base({ preset: 'pip-br', pipAspect: 2, pip: { x: 100, y: 100, width: 200, height: 100 } });
  s = movePip(s, -50, 99999);
  assert.deepEqual(s.pip, { x: 0, y: 1820, width: 200, height: 100 });
  s = movePip(s, 99999, -10);
  assert.deepEqual(s.pip, { x: 880, y: 0, width: 200, height: 100 });

  const locked = resizePip(s, 300, 999, { keepAspect: true });
  near(locked.pip.width, 300); near(locked.pip.height, 150);
  const unlocked = resizePip(s, 300, 500, { keepAspect: false });
  near(unlocked.pip.width, 300); near(unlocked.pip.height, 500);
  const huge = resizePip(s, 5000, 5000, { keepAspect: false });
  assert.ok(huge.pip.width <= CANVAS.width && huge.pip.height <= CANVAS.height);
  const hugeLocked = resizePip(s, 5000, 1, { keepAspect: true });
  near(hugeLocked.pip.width, 1080); near(hugeLocked.pip.height, 540);

  assert.throws(() => resizePip(s, 0, 10), RangeError);
  assert.throws(() => resizePip(s, 10, -1), RangeError);
  assert.throws(() => movePip(s, NaN, 0), RangeError);
  assert.equal(setPipAspect(s, null).pipAspect, null);
  assert.throws(() => setPipAspect(s, 0), RangeError);
});
test('snap targets and magnetic snapping to edges/center', () => {
  const s = base({ pip: { x: 500, y: 300, width: 200, height: 100 } });
  assert.deepEqual(getSnapTargets(CANVAS).x, [0, 540, 1080]);
  assert.deepEqual(getSnapTargets(CANVAS).y, [0, 960, 1920]);

  const centered = snapPip(movePip(s, 445, 905), { threshold: 8 }); // centers at 540/960
  assert.equal(centered.state.pip.x, 440);
  assert.equal(centered.state.pip.y, 910);
  assert.deepEqual(centered.guides, { x: 540, y: 960 });

  const edge = snapPip(movePip(s, 876, 1816), { threshold: 8 }); // right/bottom edges
  assert.equal(edge.state.pip.x, 880);
  assert.equal(edge.state.pip.y, 1820);
  assert.deepEqual(edge.guides, { x: 1080, y: 1920 });

  const free = snapPip(movePip(s, 300, 300), { threshold: 8 });
  assert.deepEqual(free.state.pip, { x: 300, y: 300, width: 200, height: 100 });
  assert.deepEqual(free.guides, { x: null, y: null });
  assert.throws(() => snapPip(s, { threshold: -1 }), RangeError);
});
test('serialize/deserialize roundtrip is lossless and canonical', () => {
  let s = base({
    preset: 'grid-3', style: { gap: 12, margin: 24, radius: 8, borderWidth: 2 },
    pip: { x: 10, y: 20, width: 300, height: 200 }, pipAspect: null,
  });
  s = assignClips(s, ['b-clip', 'a-clip', null]);
  const json = serializeLayout(s);
  const restored = deserializeLayout(json);
  assert.deepEqual(restored, s);
  assert.equal(serializeLayout(restored), json);
  assert.throws(() => deserializeLayout('{bad'), SyntaxError);
  assert.throws(() => deserializeLayout('{"version":2}'), RangeError);
  assert.throws(() => deserializeLayout(JSON.stringify({ ...JSON.parse(json), canvas: { width: 0, height: 1 } })), RangeError);
});
test('applyOp returns inverse ops that restore prior state', () => {
  let s = base({ preset: 'grid-4', pip: { x: 100, y: 100, width: 200, height: 100 } });
  const ops = [
    { type: 'assign', cellId: 'a', clipId: 'clip-a' },
    { type: 'assign', cellId: 'a', clipId: 'clip-b' },
    { type: 'assign', cellId: 'b', clipId: 'clip-c' },
    { type: 'clear', cellId: 'b' },
    { type: 'movePip', x: 400, y: 500 },
    { type: 'resizePip', width: 320, height: 180, keepAspect: false },
    { type: 'setPipAspect', aspectRatio: 16 / 9 },
    { type: 'setStyle', style: { gap: 30, margin: 40, radius: 4, borderWidth: 6 } },
    { type: 'setPreset', preset: 'pip-bl' },
    { type: 'setPreset', preset: 'grid-4' },
  ];
  for (const op of ops) {
    const before = structuredClone(s);
    const { state: next, inverse } = applyOp(s, op);
    assert.notDeepEqual(next, before);
    assert.deepEqual(applyOp(next, inverse).state, before, `undo failed for ${op.type}`);
    s = next;
  }
  assert.throws(() => applyOp(s, { type: 'nope' }), RangeError);
  assert.throws(() => applyOp(s, null), TypeError);

  const restored = applyOp(s, { type: 'restore', state: base() });
  assert.deepEqual(restored.state, base());
  assert.deepEqual(applyOp(restored.state, restored.inverse).state, s);
});
test('immutability: operations do not mutate input state', () => {
  const s = base({ preset: 'split-v' });
  const snapshot = structuredClone(s);
  assignClip(s, 'a', 'x'); clearCell(s, 'a'); movePip(s, 1, 2); resizePip(s, 50, 50);
  setPreset(s, 'grid-4'); setStyle(s, { gap: 99 }); computeCellRects(s);
  assert.deepEqual(s, snapshot);
});
