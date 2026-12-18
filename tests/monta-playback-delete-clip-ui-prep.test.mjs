import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRecipe,
  deleteClip,
  deserializeCommand,
  deserializeRecipe,
  serializeCommand,
  serializeRecipe,
} from '../src/modules/monta-playback-delete-clip-ui-prep.mjs';

const clip = (id, startMs, durationMs) => ({ id, startMs, durationMs });
const base = (overrides = {}) => ({
  clips: [clip('a', 0, 1000), clip('b', 1000, 2000), clip('c', 3000, 1000)],
  playheadMs: 3500,
  playing: true,
  ...overrides,
});
const cmd = (clipId, ripple) => ({ type: 'deleteClip', clipId, ripple });

test('deleting a clip before the playhead shifts time only with ripple', () => {
  const ripple = deleteClip(base(), cmd('a', true));
  assert.deepEqual(ripple.state.clips, [clip('b', 0, 2000), clip('c', 2000, 1000)]);
  assert.equal(ripple.state.playheadMs, 2500);
  assert.equal(ripple.outcome.deletedPosition, 'before');
  assert.equal(ripple.outcome.playheadAction, 'shifted');
  assert.equal(ripple.outcome.playbackAction, 'continue');
  assert.equal(ripple.outcome.nextClipId, 'c');

  const plain = deleteClip(base(), cmd('a', false));
  assert.deepEqual(plain.state.clips, [clip('b', 1000, 2000), clip('c', 3000, 1000)]);
  assert.equal(plain.state.playheadMs, 3500);
  assert.equal(plain.outcome.playheadAction, 'held');
  assert.equal(plain.outcome.playbackAction, 'continue');
});

test('deleting the current clip snaps to its start and moves to next clip', () => {
  const ripple = deleteClip(base({ playheadMs: 1500 }), cmd('b', true));
  assert.deepEqual(ripple.state.clips, [clip('a', 0, 1000), clip('c', 1000, 1000)]);
  assert.equal(ripple.state.playheadMs, 1000);
  assert.equal(ripple.state.playing, true);
  assert.equal(ripple.outcome.deletedPosition, 'current');
  assert.equal(ripple.outcome.playheadAction, 'snappedToClipStart');
  assert.equal(ripple.outcome.playbackAction, 'continue');
  assert.equal(ripple.outcome.nextClipId, 'c');

  const plain = deleteClip(base({ playheadMs: 1500 }), cmd('b', false));
  assert.deepEqual(plain.state.clips, [clip('a', 0, 1000), clip('c', 3000, 1000)]);
  assert.equal(plain.state.playheadMs, 3000);
  assert.equal(plain.state.playing, true);
  assert.equal(plain.outcome.playbackAction, 'jumpToNext');
  assert.equal(plain.outcome.nextClipId, 'c');
});

test('deleting the current last clip stops at the track end', () => {
  const state = { clips: [clip('a', 0, 1000), clip('b', 1000, 1000)], playheadMs: 1500, playing: true };
  const result = deleteClip(state, cmd('b', true));
  assert.deepEqual(result.state, { clips: [clip('a', 0, 1000)], playheadMs: 1000, playing: false });
  assert.equal(result.outcome.playbackAction, 'stop');
  assert.equal(result.outcome.nextClipId, null);
});

test('deleting a clip after the playhead keeps playback position', () => {
  const result = deleteClip(base({ playheadMs: 500 }), cmd('c', true));
  assert.deepEqual(result.state.clips, [clip('a', 0, 1000), clip('b', 1000, 2000)]);
  assert.equal(result.state.playheadMs, 500);
  assert.equal(result.state.playing, true);
  assert.equal(result.outcome.deletedPosition, 'after');
  assert.equal(result.outcome.playheadAction, 'held');
  assert.equal(result.outcome.playbackAction, 'continue');
  assert.equal(result.outcome.nextClipId, 'a');
});

test('playhead is clamped to the new track end and stops when nothing remains ahead', () => {
  const state = { clips: [clip('a', 0, 1000), clip('b', 1000, 1000)], playheadMs: 2000, playing: true };
  const result = deleteClip(state, cmd('b', false));
  assert.equal(result.state.playheadMs, 1000);
  assert.equal(result.state.playing, false);
  assert.equal(result.outcome.clamped, true);
  assert.equal(result.outcome.playbackAction, 'stop');
});

test('paused playback stays idle and state inputs are not mutated', () => {
  const state = base({ playheadMs: 1500, playing: false });
  const snapshot = structuredClone(state);
  const result = deleteClip(state, cmd('b', false));
  assert.deepEqual(state, snapshot);
  assert.equal(result.state.playing, false);
  assert.equal(result.state.playheadMs, 1000);
  assert.equal(result.outcome.playbackAction, 'idle');
  assert.equal(result.outcome.nextClipId, null);
});

test('commands and recipes survive serialization round-trips', () => {
  const command = cmd('b', true);
  const encoded = serializeCommand(command);
  assert.deepEqual(deserializeCommand(encoded), command);

  const recipe = { version: 1, commands: [cmd('a', true), cmd('c', false)] };
  const encodedRecipe = serializeRecipe(recipe);
  assert.deepEqual(deserializeRecipe(encodedRecipe), recipe);
  const applied = applyRecipe(base(), deserializeRecipe(encodedRecipe));
  assert.deepEqual(applied.state, {
    clips: [clip('b', 0, 2000)],
    playheadMs: 2000,
    playing: false,
  });
  assert.equal(applied.outcomes.length, 2);
  assert.equal(applied.outcomes[0].deletedPosition, 'before');
  assert.equal(applied.outcomes[1].deletedPosition, 'current');
  assert.equal(applied.outcomes[1].playbackAction, 'stop');
});

test('invalid inputs are rejected', () => {
  assert.throws(() => deleteClip(base(), cmd('missing', true)), /unknown clip/);
  assert.throws(() => deleteClip(base(), { type: 'deleteClip', clipId: 'a', ripple: 'yes' }), TypeError);
  assert.throws(() => deleteClip(base(), { type: 'trim', clipId: 'a', ripple: true }), TypeError);
  assert.throws(() => deleteClip(base(), { type: 'deleteClip', clipId: '', ripple: true }), TypeError);
  assert.throws(() => deleteClip(base(), { ...cmd('a', true), extra: 1 }), TypeError);
  assert.throws(() => deleteClip(base({ playheadMs: -1 }), cmd('a', true)), TypeError);
  assert.throws(() => deleteClip(base({ playing: 1 }), cmd('a', true)), TypeError);
  assert.throws(() => deleteClip(base({ clips: [clip('a', 0, 1000), clip('b', 500, 1000)] }), cmd('a', true)), TypeError);
  assert.throws(() => deleteClip(base({ clips: [clip('a', 0, 1000), clip('a', 1000, 1000)] }), cmd('a', true)), TypeError);
  assert.throws(() => deleteClip(base({ clips: [clip('a', 0, 0)] }), cmd('a', true)), TypeError);
  assert.throws(() => deserializeCommand('{bad json'), TypeError);
  assert.throws(() => deserializeCommand(123), TypeError);
  assert.throws(() => deserializeCommand('{"type":"deleteClip","clipId":"a"}'), TypeError);
  assert.throws(() => deserializeRecipe('{"version":2,"commands":[]}'), TypeError);
  assert.throws(() => applyRecipe(base(), { version: 1, commands: [cmd('missing', true)] }), RangeError);
});
