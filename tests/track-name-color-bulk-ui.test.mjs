import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PALETTE,
  STATE_VERSION,
  applyBulkEdit,
  buildName,
  deserializeState,
  findNameIssues,
  previewBulkEdit,
  serializeState,
  validateOperation,
} from '../src/modules/track-name-color-bulk-ui.mjs';

const tracks = () => [
  { id: 't1', name: 'Vocal', color: '#111111', extra: 'keep' },
  { id: 't2', name: 'Guitar', color: '#222222' },
  { id: 't3', name: 'Drum', color: '#333333' },
];

test('buildName applies prefix, suffix, numbering start and digits', () => {
  assert.equal(buildName({ prefix: 'Take ', suffix: ' A', start: 3, digits: 3 }, 2, 'Vocal'), 'Take 005 A');
  assert.equal(buildName({ prefix: '{name} - ', start: 1, digits: 2 }, 0, 'Vocal'), 'Vocal - 01');
  assert.equal(buildName({ prefix: 'L', suffix: ' R' }, 0), 'L1 R');
  assert.equal(buildName({ prefix: '{n}', suffix: '_x', start: 9 }, 0), '9_x');
});

test('nameRule previews and applies to all tracks without mutation', () => {
  const input = tracks();
  const op = { type: 'nameRule', rule: { prefix: 'Take ', start: 1, digits: 2 } };
  const preview = previewBulkEdit(input, op);
  assert.deepEqual(preview.items.map((i) => i.after.name), ['Take 01', 'Take 02', 'Take 03']);
  assert.equal(preview.summary.changed, 3);
  assert.equal(preview.summary.failed, 0);
  const { tracks: out, report } = applyBulkEdit(input, op);
  assert.deepEqual(out.map((t) => t.name), ['Take 01', 'Take 02', 'Take 03']);
  assert.deepEqual(out.map((t) => t.color), ['#111111', '#222222', '#333333']);
  assert.equal(out[0].extra, 'keep');
  assert.equal(input[0].name, 'Vocal');
  assert.deepEqual(report.appliedIds, ['t1', 't2', 't3']);
});

test('targetIds limits scope and reports missing ids', () => {
  const op = { type: 'color', color: '#ABCDEF', targetIds: ['t2', 'nope', 't3'] };
  const { tracks: out, report } = applyBulkEdit(tracks(), op);
  assert.deepEqual(out.map((t) => t.color), ['#111111', '#ABCDEF', '#ABCDEF']);
  assert.deepEqual(report.appliedIds, ['t2', 't3']);
  assert.deepEqual(report.missingIds, ['nope']);
});

test('empty resulting name fails and other tracks still apply', () => {
  const input = [{ id: 'a', name: ' ', color: null }, { id: 'b', name: 'B', color: '#000' }];
  const op = { type: 'nameRule', rule: { prefix: '{name}', numbering: false } };
  const preview = previewBulkEdit(input, op);
  assert.equal(preview.items[0].error, 'empty-name');
  assert.equal(preview.items[0].ok, false);
  assert.deepEqual(preview.summary, { changed: 0, unchanged: 1, failed: 1 });
  const { tracks: out, report } = applyBulkEdit(input, op);
  assert.equal(out[0].name, ' ');
  assert.equal(out[1].name, 'B');
  assert.deepEqual(report.failedIds, ['a']);
});

test('duplicate names fail after first winner and partial apply is reported', () => {
  const input = tracks();
  const op = { type: 'nameRule', rule: { prefix: 'Same', numbering: false }, targetIds: ['t1', 't2', 't3'] };
  const { tracks: out, report } = applyBulkEdit(input, op);
  assert.deepEqual(out.map((t) => t.name), ['Same', 'Guitar', 'Drum']);
  assert.deepEqual(report.failedIds, ['t2', 't3']);
  assert.equal(report.items[1].error, 'duplicate-name');
  assert.equal(report.summary.changed, 1);
  assert.equal(report.summary.failed, 2);
});

test('duplicate name against non-target track fails', () => {
  const op = { type: 'nameRule', rule: { prefix: 'Drum', numbering: false }, targetIds: ['t1'] };
  const preview = previewBulkEdit(tracks(), op);
  assert.equal(preview.items[0].error, 'duplicate-name');
  assert.deepEqual(preview.items[0].after, { name: 'Vocal', color: '#111111' });
});

test('findNameIssues detects empty and duplicate names', () => {
  const issues = findNameIssues([
    { id: 'a', name: 'X' }, { id: 'b', name: 'X ' }, { id: 'c', name: '' }, { id: 'd', name: 'Y' },
  ]);
  assert.deepEqual(issues.emptyIds, ['c']);
  assert.deepEqual(issues.duplicates, [{ name: 'X', ids: ['a', 'b'] }]);
});

test('palette cycles with startIndex and targetIds', () => {
  const palette = ['#111111', '#222222'];
  const op = { type: 'palette', palette, startIndex: 1, targetIds: ['t1', 't2', 't3'] };
  const { tracks: out } = applyBulkEdit(tracks(), op);
  assert.deepEqual(out.map((t) => t.color), ['#222222', '#111111', '#222222']);
  const preview = previewBulkEdit(tracks(), { type: 'palette', palette: DEFAULT_PALETTE });
  assert.equal(preview.items[0].after.color, DEFAULT_PALETTE[0]);
  assert.equal(preview.items[1].after.color, DEFAULT_PALETTE[1]);
});

test('inverse restores previous names and colors including partial apply', () => {
  const input = tracks();
  const op = { type: 'nameRule', rule: { prefix: 'Same', numbering: false } };
  const first = applyBulkEdit(input, op);
  assert.deepEqual(first.inverse, {
    type: 'restore',
    entries: [{ id: 't1', name: 'Vocal', color: '#111111' }],
  });
  const undone = applyBulkEdit(first.tracks, first.inverse);
  assert.deepEqual(undone.tracks, input);
  assert.deepEqual(undone.inverse.entries, [{ id: 't1', name: 'Same', color: '#111111' }]);
});

test('inverse of no-op is empty and unchanged is counted', () => {
  const input = tracks();
  const res = applyBulkEdit(input, { type: 'color', color: '#111111', targetIds: ['t1'] });
  assert.equal(res.report.summary.unchanged, 1);
  assert.equal(res.report.summary.changed, 0);
  assert.deepEqual(res.inverse.entries, []);
});

test('restore reports missing entries as failures', () => {
  const res = applyBulkEdit(tracks(), {
    type: 'restore',
    entries: [{ id: 't2', name: 'Old', color: null }],
  });
  assert.deepEqual(res.report.failedIds, ['t1', 't3']);
  assert.equal(res.report.items[0].error, 'no-restore-entry');
  assert.deepEqual(res.tracks[1], { id: 't2', name: 'Old', color: null });
});

test('serializeState and deserializeState round trip', () => {
  const state = {
    version: STATE_VERSION,
    tracks: tracks(),
    operation: { type: 'nameRule', rule: { prefix: 'T', start: 2, digits: 2 }, targetIds: ['t1'] },
  };
  const json = serializeState(state);
  const restored = deserializeState(json);
  assert.deepEqual(restored, state);
  assert.equal(typeof json, 'string');
  assert.deepEqual(deserializeState(serializeState({ tracks: [] })).operation, null);
});

test('serializeState rejects bad input and deserializeState rejects bad JSON or version', () => {
  assert.throws(() => serializeState({ tracks: [{ id: '' }] }), /track.id/);
  assert.throws(() => deserializeState('{'), /invalid JSON/);
  assert.throws(() => deserializeState(JSON.stringify({ version: 99, tracks: [] })), /unsupported version/);
  assert.throws(() => serializeState({ tracks: [], operation: { type: 'nope' } }), /unknown operation/);
});

test('validateOperation rejects malformed operations', () => {
  assert.throws(() => validateOperation(null), /operation/);
  assert.throws(() => validateOperation({ type: 'palette', palette: [] }), /palette/);
  assert.throws(() => validateOperation({ type: 'palette', palette: ['red'] }), /invalid color/);
  assert.throws(() => validateOperation({ type: 'color', color: 'blue' }), /color/);
  assert.throws(() => validateOperation({ type: 'nameRule', rule: { digits: 0 } }), /digits/);
  assert.throws(() => validateOperation({ type: 'restore', entries: [{}] }), /restore/);
});

test('duplicate track ids are rejected', () => {
  assert.throws(() => applyBulkEdit(
    [{ id: 'x', name: 'A' }, { id: 'x', name: 'B' }],
    { type: 'color', color: '#000000' },
  ), /duplicate track id/);
});
