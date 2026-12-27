import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const between = (src, start, end) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  const j = src.indexOf(end, i + start.length);
  assert.ok(j > i, `missing ${end}`);
  return src.slice(i, j);
};

test('H88 TLU-01: edge/roll drag starts select the real edit target and commits surviving IDs', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  const edge = between(tl, 'function startEdgeDrag', 'function startRollDrag');
  assert.match(edge, /onSelectTrack\(clip\.track_id\)/);
  assert.match(edge, /onSelectClips\(\[clip\.clip_id\]\)/);
  const roll = between(tl, 'function startRollDrag', 'function startMoveDrag');
  assert.match(roll, /onSelectTrack\(leftClip\.track_id\)/);
  assert.match(roll, /onSelectClips\(\[leftClip\.clip_id, rightClip\.clip_id\]\)/);
  const up = between(tl, 'function handleWindowPointerUp', 'function clipBoxGeometry');
  assert.match(up, /reconcileClipSelection/);
});

test('H88 TLU-03: multi-clip move clamps the shared delta by the group minimum start', async () => {
  const mod = await import('../src/lib/editor/timelineMath.ts');
  assert.equal(typeof mod.reconcileClipSelection, 'function');
  assert.equal(typeof mod.clampGroupMoveDelta, 'function');
  const clips = [
    { clip_id: 'a', tl_range: { start: { num: 10 }, end: { num: 30 } } },
    { clip_id: 'b', tl_range: { start: { num: 100 }, end: { num: 120 } } },
    { clip_id: 'c', tl_range: { start: { num: 200 }, end: { num: 220 } } },
  ];
  assert.deepEqual(mod.reconcileClipSelection(['a', 'ghost', 'b', 'a'], clips), ['a', 'b']);
  assert.equal(mod.clampGroupMoveDelta(clips, ['a', 'b'], -20), -10);
  assert.equal(mod.clampGroupMoveDelta(clips, ['a', 'b'], -5), -5);
  assert.equal(mod.clampGroupMoveDelta(clips, ['a', 'b'], 25), 25);
  assert.equal(mod.clampGroupMoveDelta(clips, [], -20), -20);
  const tl = read('src/components/editor/TimelineDom.svelte');
  const up = between(tl, 'function handleWindowPointerUp', 'function clipBoxGeometry');
  assert.match(up, /clampGroupMoveDelta/);
});
