import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UNDO_SCHEMA_VERSION, MAX_BATCH_ITEMS, DEFAULT_TTL_MS, recordBatchAlign,
  undoBatch, redoBatch, getUndoUiState, serializeUndoState, parseUndoState,
} from '../src/modules/monta-sound-align-batch-undo-ui-prep.mjs';

const at = (trackId, start, duration = 1) => ({ trackId, start, duration });
const place = (clipId, trackId, start, duration = 1) => ({ clipId, ...at(trackId, start, duration) });
const mk = (overrides = {}) => recordBatchAlign({
  batchId: 'b1',
  before: [place('c1', 't1', 0), place('c2', 't1', 5), place('c3', 't2', 10)],
  after: [place('c1', 't1', 2), place('c2', 't3', 7), place('c3', 't2', 12)],
  now: 1000,
  ttlMs: 500,
  ...overrides,
});
const code = (expected) => (err) => {
  assert.equal(err.code, expected);
  return true;
};

test('recordBatchAlign builds frozen snapshot with before/after places', () => {
  const s = mk();
  assert.equal(s.version, UNDO_SCHEMA_VERSION);
  assert.equal(s.batchId, 'b1');
  assert.equal(s.createdAt, 1000);
  assert.equal(s.expiresAt, 1500);
  assert.equal(s.ttlMs, 500);
  assert.deepEqual(s.undone, []);
  assert.equal(s.items.length, 3);
  assert.deepEqual(s.items[1].before, { trackId: 't1', start: 5, duration: 1 });
  assert.deepEqual(s.items[1].after, { trackId: 't3', start: 7, duration: 1 });
  assert.ok(Object.isFrozen(s) && Object.isFrozen(s.items) && Object.isFrozen(s.items[1].before));
  assert.equal(mk({ ttlMs: undefined }).ttlMs, DEFAULT_TTL_MS);
  assert.equal(mk({ batchId: undefined }).batchId, 'align-batch');
});

test('recordBatchAlign rejects out-of-range and malformed input', () => {
  assert.throws(() => mk({ before: [place('c1', 't1', 0)], after: [place('c2', 't1', 1)] }), code('OUT_OF_RANGE'));
  assert.throws(() => mk({ before: [place('c1', 't1', -1)], after: [place('c1', 't1', 1)] }), code('OUT_OF_RANGE'));
  assert.throws(() => mk({ ttlMs: 0 }), code('OUT_OF_RANGE'));
  assert.throws(() => mk({ now: -1 }), code('OUT_OF_RANGE'));
  assert.throws(() => mk({ before: [place('c1', 't1', 0), place('c1', 't1', 1)], after: [place('c1', 't1', 2)] }), code('INVALID_INPUT'));
  assert.throws(() => mk({ before: [], after: [] }), code('OUT_OF_RANGE'));
  const big = Array.from({ length: MAX_BATCH_ITEMS + 1 }, (_, i) => place(`c${i}`, 't1', i));
  assert.throws(() => mk({ before: big, after: big }), code('OUT_OF_RANGE'));
  const max = Array.from({ length: MAX_BATCH_ITEMS }, (_, i) => place(`c${i}`, 't1', i));
  assert.equal(mk({ before: max, after: max }).items.length, MAX_BATCH_ITEMS);
  assert.throws(() => mk({ before: [{ clipId: 'c1', trackId: '', start: 0 }], after: [place('c1', 't1', 1)] }), code('INVALID_INPUT'));
});

test('undoBatch/redoBatch move all items and keep state immutable', () => {
  const s = mk();
  const u = undoBatch(s, { now: 1100 });
  assert.equal(u.changes.length, 3);
  assert.deepEqual(u.changes[1], { clipId: 'c2', from: at('t3', 7), to: at('t1', 5) });
  assert.deepEqual(u.state.undone, ['c1', 'c2', 'c3']);
  assert.deepEqual(s.undone, []);
  assert.throws(() => undoBatch(u.state, { now: 1100 }), code('NOTHING_TO_UNDO'));
  const r = redoBatch(u.state, { now: 1200 });
  assert.equal(r.changes.length, 3);
  assert.deepEqual(r.changes[1], { clipId: 'c2', from: at('t1', 5), to: at('t3', 7) });
  assert.deepEqual(r.state.undone, []);
  assert.throws(() => redoBatch(r.state, { now: 1200 }), code('NOTHING_TO_REDO'));
});

test('selective undo/redo validates selection range and skips no-ops', () => {
  const s = mk();
  const p = undoBatch(s, { clipIds: ['c2'], now: 1100 });
  assert.deepEqual(p.changes.map((c) => c.clipId), ['c2']);
  assert.deepEqual(p.state.undone, ['c2']);
  assert.throws(() => undoBatch(p.state, { clipIds: ['c2'], now: 1100 }), code('NOTHING_TO_UNDO'));
  assert.throws(() => undoBatch(s, { clipIds: ['nope'], now: 1100 }), code('CLIP_OUT_OF_RANGE'));
  assert.throws(() => undoBatch(s, { clipIds: [], now: 1100 }), code('OUT_OF_RANGE'));
  assert.throws(() => undoBatch(s, { clipIds: 'c1', now: 1100 }), code('OUT_OF_RANGE'));
  const p2 = undoBatch(p.state, { clipIds: ['c1'], now: 1150 });
  assert.deepEqual(p2.state.undone, ['c1', 'c2']);
  const full = undoBatch(s, { now: 1150 });
  const partialRedo = redoBatch(full.state, { clipIds: ['c3', 'c1'], now: 1200 });
  assert.deepEqual(partialRedo.changes.map((c) => c.clipId), ['c1', 'c3']);
  assert.deepEqual(partialRedo.state.undone, ['c2']);
  const rest = redoBatch(partialRedo.state, { now: 1250 });
  assert.deepEqual(rest.changes.map((c) => c.clipId), ['c2']);
  assert.deepEqual(rest.state.undone, []);
});

test('snapshot expiry rejects undo/redo and is reflected in UI state', () => {
  const s = mk();
  assert.throws(() => undoBatch(s, { now: 1500 }), code('SNAPSHOT_EXPIRED'));
  assert.throws(() => redoBatch(undoBatch(s, { now: 1499 }).state, { now: 1500 }), code('SNAPSHOT_EXPIRED'));
  const live = getUndoUiState(s, 1100);
  assert.deepEqual(
    { canUndo: live.canUndo, canRedo: live.canRedo, expired: live.expired, redoReason: live.redoReason, applied: live.appliedCount },
    { canUndo: true, canRedo: false, expired: false, redoReason: 'NOTHING_TO_REDO', applied: 3 },
  );
  const undone = undoBatch(s, { clipIds: ['c1'], now: 1100 }).state;
  const uiUndone = getUndoUiState(undone, 1100);
  assert.equal(uiUndone.canRedo, true);
  assert.equal(uiUndone.undoneCount, 1);
  assert.equal(uiUndone.appliedCount, 2);
  const dead = getUndoUiState(undone, 1500);
  assert.deepEqual(
    { canUndo: dead.canUndo, canRedo: dead.canRedo, expired: dead.expired, undoReason: dead.undoReason, redoReason: dead.redoReason },
    { canUndo: false, canRedo: false, expired: true, undoReason: 'SNAPSHOT_EXPIRED', redoReason: 'SNAPSHOT_EXPIRED' },
  );
  const allUndone = getUndoUiState(undoBatch(s, { now: 1100 }).state, 1100);
  assert.equal(allUndone.undoReason, 'ALREADY_UNDONE');
});

test('serialize/parse roundtrip preserves undo state and rejects bad payloads', () => {
  const s = undoBatch(mk(), { clipIds: ['c1'], now: 1100 }).state;
  const json = serializeUndoState(s);
  const parsed = parseUndoState(json);
  assert.equal(serializeUndoState(parsed), json);
  assert.deepEqual(parsed.undone, ['c1']);
  assert.ok(Object.isFrozen(parsed) && Object.isFrozen(parsed.items[0].after) && Object.isFrozen(parsed.undone));
  const redone = redoBatch(parsed, { now: 1200 });
  assert.deepEqual(redone.changes.map((c) => c.clipId), ['c1']);
  assert.equal(serializeUndoState(mk()), serializeUndoState(parseUndoState(serializeUndoState(mk()))));
  assert.throws(() => parseUndoState('{oops'), code('INVALID_INPUT'));
  assert.throws(() => parseUndoState(123), code('INVALID_INPUT'));
  assert.throws(() => parseUndoState(JSON.stringify({ ...JSON.parse(json), version: 2 })), code('INVALID_INPUT'));
  assert.throws(() => parseUndoState(JSON.stringify({ ...JSON.parse(json), undone: ['nope'] })), code('OUT_OF_RANGE'));
  assert.throws(() => parseUndoState(JSON.stringify({ ...JSON.parse(json), items: [] })), code('OUT_OF_RANGE'));
  assert.throws(() => serializeUndoState({ ...s, ttlMs: -1 }), code('INVALID_INPUT'));
});
