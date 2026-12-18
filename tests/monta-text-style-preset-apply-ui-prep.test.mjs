import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OP_TYPE, createOp, applyPreset, invertDiff, applyDiff,
  serializeOp, parseOp, serializeDiff, parseDiff,
} from '../src/modules/monta-text-style-preset-apply-ui-prep.mjs';

const preset = {
  id: 'p1',
  name: 'Bold',
  style: {
    fontFamily: 'Noto Sans KR', fontSize: 48, color: '#ffcc00',
    align: 'center', shadow: '0 2px 4px #000',
  },
};
const baseClips = () => [
  { id: 'c1', style: { fontFamily: 'Arial', fontSize: 20, color: '#111111', align: 'left', shadow: 'none' } },
  { id: 'c2', style: { fontFamily: 'Arial', fontSize: 20 }, locked: ['color'], modified: ['fontSize'] },
  { id: 'c3', style: { color: '#111111' }, locked: ['fontSize'], modified: ['color'] },
];
const op = (extra = {}) => ({ type: OP_TYPE, preset, ...extra });

test('applies full preset while preserving locked/modified props and input', () => {
  const clips = baseClips();
  const snapshot = structuredClone(clips);
  const res = applyPreset(clips, op());
  assert.deepEqual(clips, snapshot);
  assert.equal(res.clips[0].style.fontFamily, 'Noto Sans KR');
  assert.equal(res.clips[0].style.shadow, '0 2px 4px #000');
  assert.equal(res.clips[1].style.color, undefined);
  assert.equal(res.clips[1].style.fontSize, 20);
  assert.equal(res.clips[1].style.align, 'center');
  assert.deepEqual(res.skipped.filter((s) => s.clipId === 'c2'), [
    { clipId: 'c2', prop: 'fontSize', reason: 'modified' },
    { clipId: 'c2', prop: 'color', reason: 'locked' },
  ]);
  assert.equal(res.clips[2].style.color, '#111111');
  assert.equal('fontSize' in res.clips[2].style, false);
  assert.equal(res.clips[2].style.shadow, '0 2px 4px #000');
});

test('diff contains only changed props with before/after', () => {
  const clips = [{ id: 'a', style: { color: '#111111', align: 'left' } }];
  const res = applyPreset(clips, { type: OP_TYPE, preset: { style: { color: '#111111', align: 'right' } } });
  assert.deepEqual(res.diff, [{ clipId: 'a', prop: 'align', before: 'left', after: 'right' }]);
});

test('partial apply only touches selected props', () => {
  const res = applyPreset(baseClips(), op({ props: ['color', 'align'] }));
  assert.equal(res.clips[0].style.color, '#ffcc00');
  assert.equal(res.clips[0].style.align, 'center');
  assert.equal(res.clips[0].style.fontSize, 20);
  assert.ok(res.diff.every((d) => ['color', 'align'].includes(d.prop)));
  assert.equal(res.clips[2].style.color, '#111111');
  assert.equal(res.clips[2].style.align, 'center');
});

test('force overwrites modified props but never locked props', () => {
  const res = applyPreset(baseClips(), op({ force: true }));
  assert.equal(res.clips[1].style.fontSize, 48);
  assert.equal(res.clips[1].style.color, undefined);
  assert.equal(res.clips[2].style.color, '#ffcc00');
  assert.equal(res.clips[2].style.fontSize, undefined);
});

test('clipIds limits targets and rejects unknown ids', () => {
  const res = applyPreset(baseClips(), op({ clipIds: ['c1'] }));
  assert.equal(res.clips[0].style.fontSize, 48);
  assert.equal(res.clips[1].style.fontFamily, 'Arial');
  assert.ok(res.diff.every((d) => d.clipId === 'c1'));
  assert.throws(() => applyPreset(baseClips(), op({ clipIds: ['nope'] })), /unknown clip/);
});

test('reports props missing from preset as skipped', () => {
  const res = applyPreset(baseClips(), {
    type: OP_TYPE,
    preset: { style: { color: '#ffffff' } },
    props: ['color', 'shadow'],
  });
  assert.deepEqual(res.skipped.filter((s) => s.clipId === 'c1'), [
    { clipId: 'c1', prop: 'shadow', reason: 'not-in-preset' },
  ]);
  assert.equal(res.clips[0].style.shadow, 'none');
});

test('invertDiff + applyDiff restores original clips including absent props', () => {
  const clips = baseClips();
  const res = applyPreset(clips, op());
  const restored = applyDiff(res.clips, invertDiff(res.diff));
  assert.deepEqual(restored.map((c) => c.style), clips.map((c) => ({ ...c.style })));
  const forward = applyDiff(clips, res.diff);
  assert.deepEqual(forward.map((c) => c.style), res.clips.map((c) => c.style));
  const roundTrip = applyDiff(res.clips, invertDiff(parseDiff(serializeDiff(res.diff))));
  assert.deepEqual(roundTrip.map((c) => c.style), clips.map((c) => ({ ...c.style })));
});

test('op JSON round-trip preserves normalized op and result', () => {
  const original = op({ clipIds: ['c2', 'c1'], props: ['fontSize', 'align'], force: true });
  const json = serializeOp(original);
  const parsed = parseOp(json);
  assert.deepEqual(parsed, createOp(original));
  assert.equal(serializeOp(parsed), json);
  assert.deepEqual(applyPreset(baseClips(), parsed), applyPreset(baseClips(), original));
});

test('rejects malformed clips, presets, ops, diffs and JSON', () => {
  const cases = [
    [() => applyPreset('nope', op()), /clips must be an array/],
    [() => applyPreset([{ id: 'a' }, { id: 'a' }], op()), /duplicate clip id/],
    [() => applyPreset([{ id: 'a', style: { color: 'red' } }], op()), /color must be/],
    [() => applyPreset([{ id: 'a', style: { fontSize: -1 } }], op()), /fontSize must be/],
    [() => applyPreset([{ id: 'a', locked: ['size'] }], op()), /unknown prop/],
    [() => applyPreset([{ id: 'a', style: { bogus: 1 } }], op()), /unknown prop/],
    [() => applyPreset(baseClips(), op({ props: ['fontSize', 'fontSize'] })), /duplicate prop/],
    [() => applyPreset(baseClips(), op({ props: [] })), /must not be empty/],
    [() => applyPreset(baseClips(), op({ force: 'yes' })), /force must be a boolean/],
    [() => applyPreset(baseClips(), { type: 'wrong', preset }), /op.type/],
    [() => applyPreset(baseClips(), { type: OP_TYPE, preset: { style: {} } }), /at least one prop/],
    [() => applyPreset(baseClips(), { type: OP_TYPE, preset: { style: { align: 'justify' } } }), /align must be/],
    [() => applyPreset(baseClips(), { type: OP_TYPE, preset, extra: 1 }), /unknown key/],
    [() => applyPreset(baseClips(), { type: OP_TYPE, preset, clipIds: [] }), /non-empty array/],
    [() => applyPreset(baseClips(), { type: OP_TYPE, preset, clipIds: ['c1', 'c1'] }), /duplicate id/],
    [() => parseOp('{not json'), /not valid JSON/],
    [() => parseOp(123), /must be a string/],
    [() => parseDiff('[{"clipId":"c1","prop":"color","before":"#000000"}]'), /must have after/],
    [() => parseDiff('[{"clipId":"c1","prop":"color","before":"bad","after":"#000000"}]'), /color must be/],
    [() => applyDiff(baseClips(), [{ clipId: 'nope', prop: 'color', before: null, after: '#000000' }]), /unknown clip/],
    [() => applyDiff(baseClips(), [
      { clipId: 'c1', prop: 'color', before: null, after: '#000000' },
      { clipId: 'c1', prop: 'color', before: '#111111', after: '#ffffff' },
    ]), /duplicate entry/],
  ];
  for (const [fn, re] of cases) assert.throws(fn, re);
});
