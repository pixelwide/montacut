import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLEANUP_COMMANDS,
  STATE_VERSION,
  applyCleanupCommand,
  countMediaReferences,
  createCleanupState,
  deserializeCleanupState,
  deselectAllUnused,
  runCleanupRecipe,
  selectAllUnused,
  serializeCleanupState,
  setCandidateSelected,
} from '../src/modules/monta-media-pool-unused-cleanup-ui-prep.mjs';

const pool = {
  media: [
    { id: 'v-used', kind: 'video' },
    { id: 'a-used', kind: 'audio' },
    { id: 's-used', kind: 'subtitle' },
    { id: 'img-unused', kind: 'image' },
    { id: 'vid-unused', kind: 'video' },
  ],
  timelineClips: [{ mediaId: 'v-used' }, { mediaId: 'v-used' }],
  subtitleClips: [{ mediaId: 's-used' }],
  audioClips: [{ mediaId: 'a-used' }],
};

test('counts references across timeline, subtitle, and audio tracks', () => {
  assert.deepEqual(countMediaReferences(pool), {
    'v-used': 2,
    'a-used': 1,
    's-used': 1,
    'img-unused': 0,
    'vid-unused': 0,
  });
  const state = createCleanupState(pool);
  assert.equal(state.version, STATE_VERSION);
  assert.deepEqual(state.candidates, ['img-unused', 'vid-unused']);
  assert.deepEqual(state.selected, []);
});

test('batch select and deselect only touch unused candidates', () => {
  const state = createCleanupState(pool);
  const selected = selectAllUnused(state);
  assert.deepEqual(selected.selected, ['img-unused', 'vid-unused']);
  assert.deepEqual(state.selected, []);
  assert.deepEqual(deselectAllUnused(selected).selected, []);
});

test('individual selection, toggling, and non-candidate rejection', () => {
  const state = createCleanupState(pool);
  const one = setCandidateSelected(state, 'vid-unused', true);
  assert.deepEqual(one.selected, ['vid-unused']);
  assert.deepEqual(setCandidateSelected(one, 'img-unused', true).selected, ['img-unused', 'vid-unused']);
  assert.deepEqual(setCandidateSelected(one, 'vid-unused', false).selected, []);
  assert.throws(() => setCandidateSelected(state, 'v-used', true), /not an unused candidate/);
  assert.throws(() => setCandidateSelected(state, 'missing', true), /not an unused candidate/);
  assert.throws(() => setCandidateSelected(state, 'vid-unused', 'yes'), /boolean/);
});

test('rejects malformed pool input', () => {
  assert.throws(() => createCleanupState(null), /object/);
  assert.throws(() => createCleanupState({ media: 'nope' }), /media must be an array/);
  assert.throws(() => createCleanupState({ media: [{}] }), /media\[0\]\.id/);
  assert.throws(() => createCleanupState({ media: [{ id: 'a' }, { id: 'a' }] }), /duplicate media id/);
  assert.throws(() => createCleanupState({ media: [{ id: 'a' }], timelineClips: null }), /timelineClips must be an array/);
  assert.throws(() => createCleanupState({ media: [{ id: 'a' }], timelineClips: [{}] }), /timelineClips\[0\]\.mediaId/);
  assert.throws(
    () => createCleanupState({ media: [{ id: 'a' }], audioClips: [{ mediaId: 'ghost' }] }),
    /unknown media reference/,
  );
});

test('commands and recipes drive the same operations for AI/API callers', () => {
  const state = runCleanupRecipe(pool, [
    CLEANUP_COMMANDS.selectAll,
    { op: 'deselect', mediaId: 'img-unused' },
    { op: 'toggle', mediaId: 'vid-unused' },
    { op: 'toggle', mediaId: 'vid-unused' },
  ]);
  assert.deepEqual(state.selected, ['vid-unused']);
  assert.deepEqual(applyCleanupCommand(state, { op: 'deselectAll' }).selected, []);
  assert.throws(() => applyCleanupCommand(state, { op: 'select' }), /command\.mediaId/);
  assert.throws(() => applyCleanupCommand(state, { op: 'explode' }), /unsupported cleanup command/);
  assert.throws(() => runCleanupRecipe(pool, 'selectAll'), /commands must be an array/);
});

test('serialization round-trips state and rejects tampered payloads', () => {
  const state = setCandidateSelected(createCleanupState(pool), 'img-unused', true);
  const json = serializeCleanupState(state);
  const restored = deserializeCleanupState(json);
  assert.deepEqual(restored, state);
  assert.equal(serializeCleanupState(restored), json);
  assert.throws(() => deserializeCleanupState('{'), /valid JSON/);
  assert.throws(() => deserializeCleanupState(42), /string/);
  assert.throws(() => deserializeCleanupState(JSON.stringify({ ...state, version: 9 })), /version/);
  assert.throws(() => deserializeCleanupState(JSON.stringify({ ...state, selected: ['v-used'] })), /not an unused candidate/);
  assert.throws(
    () => deserializeCleanupState(JSON.stringify({ ...state, counts: { ...state.counts, 'v-used': -1 } })),
    /invalid reference count/,
  );
});
