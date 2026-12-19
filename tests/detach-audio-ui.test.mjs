import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DETACH_MODES,
  canDetachClip,
  planDetach,
  applyDetach,
  undoDetach,
  serializePlan,
  deserializePlan,
} from '../src/modules/detach-audio-ui.mjs';

function project() {
  return {
    tracks: [
      { id: 'v1', kind: 'video' },
      { id: 'a1', kind: 'audio' },
      { id: 'a2', kind: 'audio' },
    ],
    clips: [
      { id: 'c1', trackId: 'v1', start: 0, duration: 5, hasAudio: true, audioMuted: false, linkGroupId: null },
      { id: 'c2', trackId: 'v1', start: 6, duration: 3, hasAudio: false },
      { id: 'c3', trackId: 'v1', start: 10, duration: 4, hasAudio: true },
      { id: 'a-old', trackId: 'a1', start: 0, duration: 2, hasAudio: true },
    ],
  };
}

function expectCode(fn, code) {
  assert.throws(fn, err => err.code === code);
}

test('modes exported', () => {
  assert.deepEqual([...DETACH_MODES], ['mute-original', 'remove-original', 'keep-link']);
});

test('canDetachClip boundaries', () => {
  const p = project();
  assert.deepEqual(canDetachClip(p, 'c1'), { canDetach: true, reason: null });
  assert.equal(canDetachClip(p, 'c2').reason, 'no-audio');
  assert.equal(canDetachClip(p, 'nope').reason, 'clip-not-found');
  assert.equal(canDetachClip(p, 'a-old').reason, 'not-video-track');
  p.clips.push({ id: 'orphan', trackId: 'gone', start: 0, duration: 1, hasAudio: true });
  assert.equal(canDetachClip(p, 'orphan').reason, 'missing-track');
  expectCode(() => canDetachClip(p, ''), 'invalid-argument');
});

test('mute-original single plan and inverse info', () => {
  const p = project();
  const plan = planDetach(p, { clipIds: ['c1'] });
  assert.equal(plan.ok, true);
  assert.equal(plan.mode, 'mute-original');
  assert.equal(plan.conflicts.length, 0);
  const item = plan.items[0];
  assert.equal(item.clipId, 'c1');
  assert.equal(item.audioClip.id, 'detached-c1');
  assert.equal(item.audioClip.trackId, 'a2');
  assert.equal(item.audioClip.start, 0);
  assert.equal(item.audioClip.duration, 5);
  assert.equal(item.audioClip.hasAudio, true);
  assert.deepEqual(item.originalPatch, { audioMuted: true });
  assert.deepEqual(plan.inverse.operations[0], {
    clipId: 'c1',
    createdClipId: 'detached-c1',
    targetTrackId: 'a2',
    previous: { audioMuted: false, hasAudio: true, linkGroupId: null },
  });
  // planning does not mutate input
  assert.equal(p.clips[0].audioMuted, false);
  assert.equal(p.clips.length, 4);
});

test('remove-original clears source audio, keep-link links both clips', () => {
  const p = project();
  const removed = planDetach(p, { clipIds: ['c1'], mode: 'remove-original' });
  assert.deepEqual(removed.items[0].originalPatch, { hasAudio: false });
  assert.equal(removed.items[0].audioClip.linkGroupId, null);

  const linked = planDetach(p, { clipIds: ['c3'], mode: 'keep-link' });
  assert.deepEqual(linked.items[0].originalPatch, { audioMuted: true, linkGroupId: 'link-c3' });
  assert.equal(linked.items[0].audioClip.linkGroupId, 'link-c3');

  p.clips[0].linkGroupId = 'existing-group';
  const reused = planDetach(p, { clipIds: ['c1'], mode: 'keep-link' });
  assert.equal(reused.items[0].audioClip.linkGroupId, 'existing-group');
});

test('overlap placement searches free audio track and respects autoPlace', () => {
  const p = project();
  // a1 is occupied by a-old at 0..2, so c1 should move to a2
  const auto = planDetach(p, { clipIds: ['c1'] });
  assert.equal(auto.items[0].audioClip.trackId, 'a2');

  const preferred = planDetach(p, { clipIds: ['c1'], targetTrackId: 'a2' });
  assert.equal(preferred.items[0].audioClip.trackId, 'a2');

  const strict = planDetach(p, { clipIds: ['c1'], targetTrackId: 'a1', autoPlace: false });
  assert.equal(strict.ok, false);
  assert.deepEqual(strict.conflicts, [{ clipId: 'c1', code: 'track-overlap' }]);
  assert.equal(strict.items.length, 0);

  const full = project();
  full.clips.push({ id: 'block1', trackId: 'a1', start: 0, duration: 5, hasAudio: true });
  full.clips.push({ id: 'block2', trackId: 'a2', start: 0, duration: 5, hasAudio: true });
  const blocked = planDetach(full, { clipIds: ['c1'] });
  assert.deepEqual(blocked.conflicts, [{ clipId: 'c1', code: 'no-available-track' }]);
});

test('no audio tracks yields no-audio-track conflict', () => {
  const p = { tracks: [{ id: 'v1', kind: 'video' }], clips: [{ id: 'c1', trackId: 'v1', start: 0, duration: 2, hasAudio: true }] };
  const plan = planDetach(p, { clipIds: ['c1'] });
  assert.deepEqual(plan.conflicts, [{ clipId: 'c1', code: 'no-audio-track' }]);
});

test('batch detach collects conflicts, dedupes ids, and avoids overlap between new clips', () => {
  const p = project();
  // c3 (10..14) needs a2 because a1 occupied at 0..2 only? both free at 10..14 -> a1.
  // Add overlapping source on same range to force second onto a2.
  p.clips.push({ id: 'c4', trackId: 'v1', start: 10, duration: 4, hasAudio: true });
  const plan = planDetach(p, { clipIds: ['c1', 'c2', 'c3', 'c4', 'c1', 'missing'] });
  assert.equal(plan.ok, false);
  assert.deepEqual(plan.items.map(i => i.clipId), ['c1', 'c3', 'c4']);
  assert.equal(plan.items[1].audioClip.trackId, 'a1');
  assert.equal(plan.items[2].audioClip.trackId, 'a2');
  assert.deepEqual(plan.conflicts, [
    { clipId: 'c2', code: 'no-audio' },
    { clipId: 'missing', code: 'clip-not-found' },
  ]);
  assert.equal(plan.inverse.operations.length, 3);
});

test('applyDetach then undoDetach restores project immutably', () => {
  const p = project();
  const plan = planDetach(p, { clipIds: ['c1', 'c3'], mode: 'keep-link' });
  const applied = applyDetach(p, plan);
  assert.equal(p.clips.length, 4);
  assert.equal(applied.clips.length, 6);
  const c1 = applied.clips.find(c => c.id === 'c1');
  assert.equal(c1.audioMuted, true);
  assert.equal(c1.linkGroupId, 'link-c1');
  const added = applied.clips.find(c => c.id === 'detached-c1');
  assert.equal(added.trackId, 'a2');
  assert.equal(added.linkGroupId, 'link-c1');

  const undone = undoDetach(applied, plan);
  assert.equal(undone.clips.length, p.clips.length);
  assert.equal(undone.clips.find(c => c.id === 'detached-c1'), undefined);
  const restored = undone.clips.find(c => c.id === 'c1');
  assert.deepEqual(
    { hasAudio: restored.hasAudio, audioMuted: restored.audioMuted, linkGroupId: restored.linkGroupId },
    { hasAudio: true, audioMuted: false, linkGroupId: null },
  );
});

test('serialize/deserialize roundtrip and rejection', () => {
  const plan = planDetach(project(), { clipIds: ['c1'], mode: 'remove-original' });
  const text = serializePlan(plan);
  assert.equal(typeof text, 'string');
  assert.deepEqual(deserializePlan(text), plan);
  expectCode(() => deserializePlan(''), 'invalid-serialized');
  expectCode(() => deserializePlan('{bad'), 'invalid-serialized');
  expectCode(() => deserializePlan(JSON.stringify({ schema: 'monta.detach-audio-plan', version: 2, plan })), 'invalid-serialized');
  expectCode(() => deserializePlan(JSON.stringify({ schema: 'monta.detach-audio-plan', version: 1, plan: { mode: 'x' } })), 'invalid-serialized');
  expectCode(() => deserializePlan(42), 'invalid-serialized');
});

test('empty selection returns empty ok plan', () => {
  const plan = planDetach(project(), { clipIds: [] });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.items, []);
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(plan.inverse.operations, []);
});

test('invalid inputs are rejected with codes', () => {
  expectCode(() => planDetach(null, { clipIds: [] }), 'invalid-project');
  expectCode(() => planDetach({ tracks: [], clips: 'x' }, { clipIds: [] }), 'invalid-project');
  expectCode(() => planDetach({ tracks: [{ id: 'a', kind: 'audio' }, { id: 'a', kind: 'audio' }], clips: [] }, { clipIds: [] }), 'invalid-project');
  expectCode(() => planDetach({ tracks: [], clips: [{ id: 'c', trackId: 'v', start: 0, duration: 0, hasAudio: true }] }, { clipIds: ['c'] }), 'invalid-project');
  expectCode(() => planDetach({ tracks: [], clips: [{ id: 'c', trackId: 'v', start: -1, duration: 1, hasAudio: true }] }, { clipIds: ['c'] }), 'invalid-project');
  expectCode(() => planDetach(project(), { clipIds: 'c1' }), 'invalid-options');
  expectCode(() => planDetach(project(), { clipIds: ['c1'], mode: 'bogus' }), 'invalid-mode');
  expectCode(() => planDetach(project(), { clipIds: ['c1'], targetTrackId: 'v1' }), 'invalid-target-track');
  expectCode(() => planDetach(project(), { clipIds: ['c1'], targetTrackId: 'gone' }), 'invalid-target-track');
  expectCode(() => planDetach(project(), { clipIds: ['c1'], autoPlace: 'yes' }), 'invalid-options');
  expectCode(() => applyDetach(project(), { items: [] }), 'invalid-plan');
  expectCode(() => serializePlan({}), 'invalid-plan');
});
