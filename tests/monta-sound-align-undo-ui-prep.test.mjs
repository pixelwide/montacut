import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UNDO_SCHEMA_VERSION, MAX_CLIPS, DEFAULT_TTL_MS, STATUS, COMMAND, createAlignSnapshot,
  applyAlign, undoAlign, reapplyAlign, runAlignCommand, getOverlapWarnings, getAlignUiState,
  serializeAlignState, parseAlignState,
} from '../src/modules/monta-sound-align-undo-ui-prep.mjs';

const p = (clipId, trackId, start, duration = 2) => ({ clipId, trackId, start, duration });
const BEFORE = [p('c1', 't1', 0), p('c2', 't1', 4), p('c3', 't2', 10)];
const AFTER = [p('c1', 't1', 5), p('c2', 't1', 6), p('c3', 't2', 12)];
const mk = (o = {}) => createAlignSnapshot({ batchId: 'b1', before: BEFORE, after: AFTER, now: 1000, ttlMs: 500, ...o });
const code = (expected) => (err) => { assert.equal(err.code, expected); return true; };
const statuses = (s) => s.clips.map((c) => c.status);
const place = (trackId, start, duration = 2) => ({ trackId, start, duration });
test('createAlignSnapshot builds frozen pending snapshot with before/after', () => {
  const s = mk(); assert.deepEqual([s.version, s.batchId, s.createdAt, s.expiresAt], [UNDO_SCHEMA_VERSION, 'b1', 1000, 1500]);
  assert.deepEqual(statuses(s), [STATUS.PENDING, STATUS.PENDING, STATUS.PENDING]);
  assert.deepEqual([s.clips[0].before, s.clips[0].after], [place('t1', 0), place('t1', 5)]);
  assert.ok(Object.isFrozen(s) && Object.isFrozen(s.clips) && Object.isFrozen(s.clips[0].after));
  assert.equal(mk({ ttlMs: undefined }).ttlMs, DEFAULT_TTL_MS);
  assert.equal(mk({ batchId: undefined }).batchId, 'align-batch');
  assert.deepEqual(getOverlapWarnings(s), []);
});
test('createAlignSnapshot rejects malformed and out-of-range input', () => {
  assert.throws(() => mk({ before: [p('c1', 't1', 0)], after: [p('c2', 't1', 1)] }), code('OUT_OF_RANGE'));
  assert.throws(() => mk({ before: [p('c1', 't1', 0), p('c1', 't1', 1)], after: [p('c1', 't1', 2)] }), code('DUPLICATE_CLIP_ID'));
  assert.throws(() => mk({ before: [p('c1', 't1', -1)], after: [p('c1', 't1', 1)] }), code('OUT_OF_RANGE'));
  assert.throws(() => mk({ before: [p('c1', 't1', 0, -1)], after: [p('c1', 't1', 1)] }), code('OUT_OF_RANGE'));
  assert.throws(() => mk({ before: [p('c1', '', 0)], after: [p('c1', 't1', 1)] }), code('INVALID_INPUT'));
  assert.throws(() => mk({ before: 'x' }), code('INVALID_INPUT'));
  assert.throws(() => mk({ now: -1 }), code('OUT_OF_RANGE')); assert.throws(() => mk({ ttlMs: 0 }), code('OUT_OF_RANGE'));
  assert.throws(() => mk({ batchId: ' ' }), code('INVALID_INPUT')); assert.throws(() => mk({ before: [], after: [] }), code('OUT_OF_RANGE'));
  const big = Array.from({ length: MAX_CLIPS + 1 }, (_, i) => p(`c${i}`, 't1', i));
  const max = Array.from({ length: MAX_CLIPS }, (_, i) => p(`c${i}`, 't1', i));
  assert.throws(() => mk({ before: big, after: big }), code('OUT_OF_RANGE')); assert.equal(mk({ before: max, after: max }).clips.length, MAX_CLIPS);
});
test('applyAlign supports per-clip apply and exclude selection', () => {
  const s = mk(); const r = applyAlign(s, { exclude: ['c2'], now: 1100 });
  assert.deepEqual(statuses(r.state), [STATUS.APPLIED, STATUS.EXCLUDED, STATUS.APPLIED]); assert.deepEqual(r.changes.map((c) => c.clipId), ['c1', 'c3']);
  assert.deepEqual(r.changes[0], { clipId: 'c1', from: place('t1', 0), to: place('t1', 5) });
  assert.equal(r.warnings.length, 0); assert.deepEqual(statuses(s), [STATUS.PENDING, STATUS.PENDING, STATUS.PENDING]);
  assert.ok(Object.isFrozen(r) && Object.isFrozen(r.state) && Object.isFrozen(r.changes) && Object.isFrozen(r.command));
  assert.deepEqual(r.command, { type: COMMAND.APPLY, batchId: 'b1', clipIds: null, exclude: ['c2'] });
  const subset = applyAlign(s, { clipIds: ['c2'], now: 1100 });
  assert.deepEqual([statuses(subset.state), subset.warnings], [[STATUS.PENDING, STATUS.APPLIED, STATUS.PENDING], []]);
  const onlyExcluded = applyAlign(s, { clipIds: ['c1'], exclude: ['c1'], now: 1100 });
  assert.deepEqual([onlyExcluded.changes, statuses(onlyExcluded.state)], [[], [STATUS.EXCLUDED, STATUS.PENDING, STATUS.PENDING]]);
  assert.throws(() => applyAlign(r.state, { exclude: ['c2'], now: 1100 }), code('NOTHING_TO_APPLY'));
  assert.throws(() => applyAlign(s, { clipIds: [], now: 1100 }), code('OUT_OF_RANGE'));
  assert.throws(() => applyAlign(s, { clipIds: 'c1', now: 1100 }), code('OUT_OF_RANGE'));
  assert.throws(() => applyAlign(s, { exclude: 'c1', now: 1100 }), code('OUT_OF_RANGE'));
  assert.throws(() => applyAlign(s, { clipIds: ['nope'], now: 1100 }), code('CLIP_OUT_OF_RANGE'));
});
test('overlap warnings list applied overlaps and clear on exclude/undo', () => {
  const all = applyAlign(mk(), { now: 1100 });
  assert.deepEqual(all.warnings, [{ trackId: 't1', clipIds: ['c1', 'c2'], overlapStart: 6, overlapEnd: 7, overlapMs: 1 }]);
  assert.ok(Object.isFrozen(all.warnings) && Object.isFrozen(all.warnings[0]) && Object.isFrozen(all.warnings[0].clipIds));
  assert.equal(getOverlapWarnings(all.state).length, 1); assert.deepEqual(applyAlign(mk(), { exclude: ['c2'], now: 1100 }).warnings, []);
  assert.deepEqual(applyAlign(mk(), { clipIds: ['c1', 'c3'], now: 1100 }).warnings, []);
  const zeroDur = mk({ before: [p('c1', 't1', 0, 0), p('c2', 't1', 0, 0)], after: [p('c1', 't1', 1, 0), p('c2', 't1', 1, 0)] });
  assert.deepEqual(applyAlign(zeroDur, { now: 1100 }).warnings, []);
});
test('undoAlign and reapplyAlign cover full, partial, and re-apply flows', () => {
  const applied = applyAlign(mk(), { now: 1100 }).state;
  const partial = undoAlign(applied, { clipIds: ['c1'], now: 1150 });
  assert.deepEqual(statuses(partial.state), [STATUS.UNDONE, STATUS.APPLIED, STATUS.APPLIED]);
  assert.deepEqual(partial.changes, [{ clipId: 'c1', from: place('t1', 5), to: place('t1', 0) }]);
  assert.equal(partial.warnings.length, 0); assert.deepEqual(statuses(applied), [STATUS.APPLIED, STATUS.APPLIED, STATUS.APPLIED]);
  assert.throws(() => undoAlign(partial.state, { clipIds: ['c1'], now: 1150 }), code('NOTHING_TO_UNDO'));
  assert.throws(() => undoAlign(partial.state, { clipIds: ['nope'], now: 1150 }), code('CLIP_OUT_OF_RANGE'));
  assert.throws(() => undoAlign(partial.state, { clipIds: [], now: 1150 }), code('OUT_OF_RANGE')); const full = undoAlign(applied, { now: 1160 });
  assert.deepEqual(statuses(full.state), [STATUS.UNDONE, STATUS.UNDONE, STATUS.UNDONE]); assert.equal(full.changes.length, 3);
  const back = reapplyAlign(partial.state, { clipIds: ['c1'], now: 1200 });
  assert.deepEqual(statuses(back.state), [STATUS.APPLIED, STATUS.APPLIED, STATUS.APPLIED]); assert.equal(back.warnings.length, 1);
  assert.deepEqual(back.command, { type: COMMAND.REAPPLY, batchId: 'b1', clipIds: ['c1'] });
  assert.throws(() => reapplyAlign(back.state, { now: 1200 }), code('NOTHING_TO_REAPPLY'));
  assert.throws(() => reapplyAlign(partial.state, { clipIds: ['c2'], now: 1200 }), code('NOTHING_TO_REAPPLY'));
  assert.deepEqual(statuses(reapplyAlign(full.state, { now: 1210 }).state), [STATUS.APPLIED, STATUS.APPLIED, STATUS.APPLIED]);
});
test('snapshot expiry rejects transitions and is reflected in UI state', () => {
  const s = mk(); assert.throws(() => applyAlign(s, { now: 1500 }), code('SNAPSHOT_EXPIRED'));
  assert.throws(() => undoAlign(s, { now: 1500 }), code('SNAPSHOT_EXPIRED'));
  assert.throws(() => reapplyAlign(s, { now: 1500 }), code('SNAPSHOT_EXPIRED'));
  assert.throws(() => applyAlign(s, { now: Number.NaN }), code('OUT_OF_RANGE')); const d = getAlignUiState(s, 1500);
  assert.deepEqual([d.expired, d.canApply, d.canUndo, d.canReapply, d.applyReason, d.undoReason, d.reapplyReason],
    [true, false, false, false, 'SNAPSHOT_EXPIRED', 'SNAPSHOT_EXPIRED', 'SNAPSHOT_EXPIRED']);
});
test('getAlignUiState reports counts, button flags, reasons, warnings, per-clip flags', () => {
  const pending = getAlignUiState(mk(), 1100);
  assert.deepEqual([pending.total, pending.pending, pending.applied, pending.excluded, pending.undone], [3, 3, 0, 0, 0]);
  assert.deepEqual([pending.canApply, pending.canUndo, pending.canReapply, pending.applyReason, pending.undoReason, pending.reapplyReason],
    [true, false, false, null, 'NOTHING_TO_UNDO', 'NOTHING_TO_REAPPLY']);
  const applied = applyAlign(mk(), { exclude: ['c2'], now: 1100 }).state;
  const ui = getAlignUiState(undoAlign(applied, { clipIds: ['c1'], now: 1150 }).state, 1150);
  assert.deepEqual([ui.pending, ui.applied, ui.excluded, ui.undone], [0, 1, 1, 1]);
  assert.deepEqual([ui.canApply, ui.canUndo, ui.canReapply, ui.warningCount], [true, true, true, 0]);
  assert.deepEqual(ui.clips.map((c) => [c.clipId, c.status, c.canApply, c.canUndo, c.canReapply]), [
    ['c1', STATUS.UNDONE, true, false, true], ['c2', STATUS.EXCLUDED, true, false, false], ['c3', STATUS.APPLIED, false, true, false],
  ]); const uiDone = getAlignUiState(applyAlign(mk(), { now: 1100 }).state, 1100);
  assert.deepEqual([uiDone.canApply, uiDone.canUndo, uiDone.warningCount, uiDone.applyReason], [false, true, 1, 'NOTHING_TO_APPLY']);
  assert.equal(uiDone.warnings[0].clipIds.join(','), 'c1,c2');
});
test('serializeAlignState/parseAlignState roundtrip and reject bad payloads', () => {
  const s = undoAlign(applyAlign(mk(), { now: 1100 }).state, { clipIds: ['c2'], now: 1150 }).state;
  const json = serializeAlignState(s); const parsed = parseAlignState(json);
  assert.equal(serializeAlignState(parsed), json); assert.deepEqual(statuses(parsed), [STATUS.APPLIED, STATUS.UNDONE, STATUS.APPLIED]);
  assert.ok(Object.isFrozen(parsed) && Object.isFrozen(parsed.clips[0].before)); assert.equal(reapplyAlign(parsed, { now: 1200 }).changes.length, 1);
  assert.throws(() => parseAlignState('{oops'), code('INVALID_INPUT')); assert.throws(() => parseAlignState(123), code('INVALID_INPUT'));
  assert.throws(() => parseAlignState('null'), code('INVALID_INPUT')); const obj = JSON.parse(json);
  assert.throws(() => parseAlignState(JSON.stringify({ ...obj, version: 2 })), code('INVALID_INPUT'));
  assert.throws(() => parseAlignState(JSON.stringify({ ...obj, clips: [] })), code('OUT_OF_RANGE'));
  assert.throws(() => parseAlignState(JSON.stringify({ ...obj, clips: [{ ...obj.clips[0], status: 'weird' }] })), code('INVALID_INPUT'));
  assert.throws(() => parseAlignState(JSON.stringify({ ...obj, clips: [obj.clips[0], obj.clips[0]] })), code('INVALID_INPUT'));
  assert.throws(() => parseAlignState(JSON.stringify({ ...obj, ttlMs: -1 })), code('OUT_OF_RANGE'));
  assert.throws(() => serializeAlignState({ ...s, batchId: '' }), code('INVALID_INPUT'));
});
test('commands from operations replay through runAlignCommand for AI API and recipes', () => {
  const s = mk(); const applied = applyAlign(s, { exclude: ['c2'], now: 1100 });
  const wire = JSON.parse(JSON.stringify(applied.command)); assert.deepEqual(wire, applied.command);
  assert.equal(serializeAlignState(runAlignCommand(s, wire, { now: 1100 }).state), serializeAlignState(applied.state));
  const undone = undoAlign(applied.state, { clipIds: ['c1'], now: 1150 });
  const undoWire = JSON.parse(JSON.stringify(undone.command));
  assert.equal(serializeAlignState(runAlignCommand(applied.state, undoWire, { now: 1150 }).state), serializeAlignState(undone.state));
  const redone = reapplyAlign(undone.state, { clipIds: ['c1'], now: 1200 });
  const redoWire = JSON.parse(JSON.stringify(redone.command));
  assert.equal(serializeAlignState(runAlignCommand(undone.state, redoWire, { now: 1200 }).state), serializeAlignState(redone.state));
  assert.throws(() => runAlignCommand(s, { ...applied.command, batchId: 'other' }, { now: 1100 }), code('INVALID_INPUT'));
  assert.throws(() => runAlignCommand(s, { type: 'sound-align.explode', batchId: 'b1' }, { now: 1100 }), code('UNKNOWN_COMMAND'));
  assert.throws(() => runAlignCommand(s, null, { now: 1100 }), code('INVALID_INPUT'));
  assert.throws(() => runAlignCommand(s, applied.command, { now: 1500 }), code('SNAPSHOT_EXPIRED'));
});
