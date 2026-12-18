import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LIMIT, DEFAULT_PLATFORM, MAC_ONLY, PLATFORMS,
  addRestorePoint, listRestorePoints, normalizeRestorePoints, parseRestorePoints,
  planRestore, planRetention, runInstruction, runOperation, stringifyRestorePoints,
} from '../src/modules/monta-autobackup-restore-point-ui-prep.mjs';

const rec = (id, createdAt, extra = {}) => ({
  id, createdAt, reason: 'auto save', summary: '2 cuts added', ...extra,
});
const base = [
  rec('a', '2025-01-01T00:00:00Z', { pinned: true, revision: 'rev-a' }),
  rec('b', '2025-01-02T00:00:00Z', { revision: 'rev-b' }),
  rec('c', '2025-01-03T00:00:00Z', { revision: 'rev-c', summary: '3 cuts removed' }),
];

test('normalize sorts newest-first and normalizes timezone to UTC', () => {
  const out = normalizeRestorePoints([
    rec('x', '2025-01-02T09:00:00+09:00'),
    rec('y', '2025-01-01T00:00:00Z'),
  ]);
  assert.deepEqual(out.map((p) => p.id), ['x', 'y']);
  assert.equal(out[0].createdAt, '2025-01-02T00:00:00.000Z');
  assert.equal(out[0].pinned, false);
  assert.equal(out[0].revision, null);
});

test('normalize merges duplicate instants deterministically and keeps pinned', () => {
  const out = normalizeRestorePoints([
    rec('b', '2025-01-01T00:00:00Z', { pinned: false }),
    rec('a', '2025-01-01T00:00:00Z', { pinned: true, revision: 'rev-a' }),
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'a');
  assert.equal(out[0].pinned, true);
  assert.equal(out[0].revision, 'rev-a');
});

test('normalize rejects invalid input', () => {
  assert.throws(() => normalizeRestorePoints('nope'), TypeError);
  assert.throws(() => normalizeRestorePoints([null]), TypeError);
  assert.throws(() => normalizeRestorePoints([rec('a', '2025-01-01T00:00:00')]), TypeError);
  assert.throws(() => normalizeRestorePoints([rec('a', '2025-01-01T00:00:00Z', { reason: ' ' })]), TypeError);
  assert.throws(() => normalizeRestorePoints([rec('a', '2025-01-01T00:00:00Z', { summary: '' })]), TypeError);
  assert.throws(() => normalizeRestorePoints([rec('a', '2025-01-01T00:00:00Z', { pinned: 'yes' })]), TypeError);
  assert.throws(() => normalizeRestorePoints([rec('a', '2025-01-01T00:00:00Z', { revision: 7 })]), TypeError);
  assert.throws(() => normalizeRestorePoints([
    rec('a', '2025-01-01T00:00:00Z'), rec('a', '2025-01-02T00:00:00Z'),
  ]), /duplicate id/);
});

test('addRestorePoint derives id, merges same instant, and prunes oldest unpinned', () => {
  const derived = addRestorePoint([], { createdAt: '2025-02-01T00:00:00Z', reason: 'manual', summary: 'initial' });
  assert.equal(derived.point.id, `rp-${Date.parse('2025-02-01T00:00:00Z')}`);
  assert.equal(derived.points.length, 1);
  const merged = addRestorePoint([rec('a', '2025-01-01T00:00:00Z')], rec('z', '2025-01-01T00:00:00Z', { pinned: true }));
  assert.equal(merged.points.length, 1);
  assert.equal(merged.point.id, 'a');
  assert.equal(merged.point.pinned, true);
  const capped = addRestorePoint(base, rec('d', '2025-01-04T00:00:00Z'), { limit: 2 });
  assert.deepEqual(capped.points.map((p) => p.id), ['d', 'c', 'a']); // pinned a survives
  assert.deepEqual(capped.removed.map((p) => p.id), ['b']);
  assert.deepEqual(planRetention(base, { limit: 0 }).points.map((p) => p.id), ['a']);
  assert.throws(() => addRestorePoint(base, rec('d', '2025-01-04T00:00:00Z'), { limit: -1 }), TypeError);
  assert.throws(() => addRestorePoint(base, { ...rec('d', '2025-01-04T00:00:00Z'), id: '' }), TypeError);
});

test('listRestorePoints supports sorting, search, pinned filter, and date range', () => {
  assert.deepEqual(listRestorePoints(base).map((p) => p.id), ['c', 'b', 'a']);
  assert.deepEqual(listRestorePoints(base, { sort: 'oldest' }).map((p) => p.id), ['a', 'b', 'c']);
  assert.deepEqual(listRestorePoints(base, { query: 'REMOVED' }).map((p) => p.id), ['c']);
  assert.deepEqual(listRestorePoints(base, { query: 'auto save', pinnedOnly: true }).map((p) => p.id), ['a']);
  const ranged = { from: '2025-01-02T00:00:00Z', to: '2025-01-03T00:00:00Z' };
  assert.deepEqual(listRestorePoints(base, ranged).map((p) => p.id), ['c', 'b']);
  assert.throws(() => listRestorePoints(base, { sort: 'random' }), TypeError);
  assert.throws(() => listRestorePoints(base, { query: 1 }), TypeError);
  assert.throws(() => listRestorePoints(base, { pinnedOnly: 'yes' }), TypeError);
  assert.throws(() => listRestorePoints(base, { from: 'yesterday' }), TypeError);
});

test('planRestore decides auto-preserve of current state before restore', () => {
  const clean = planRestore(base, { restorePointId: 'b', current: { dirty: false, revision: 'rev-b' } });
  assert.equal(clean.mustPreserve, false);
  assert.equal(clean.preserveReason, null);
  assert.equal(clean.preserveRequest, null);
  assert.deepEqual(clean.commands, ["monta project restore --point 'b'"]);
  const dirty = planRestore(base, { restorePointId: 'b', current: { dirty: true, revision: 'rev-b' } });
  assert.equal(dirty.mustPreserve, true);
  assert.equal(dirty.preserveReason, 'auto-before-restore:b');
  assert.equal(dirty.commands.length, 2);
  assert.match(dirty.commands[0], /^monta project backup --reason 'auto-before-restore:b'/);
  assert.equal(dirty.preserveRequest.path, `${PLATFORMS.darwin.backupRoot}/b-pre-restore`);
  for (const current of [{ dirty: false, revision: 'rev-c' }, { dirty: false }, {}]) {
    assert.equal(planRestore(base, { restorePointId: 'b', current }).mustPreserve, true);
  }
  const win = planRestore(base, { restorePointId: 'b', current: {}, platform: 'win32' });
  assert.equal(win.platform, 'win32');
  assert.match(win.commands[1], /--point "b"/);
  assert.throws(() => planRestore(base, { restorePointId: 'nope' }), /not found/);
  assert.throws(() => planRestore(base, { restorePointId: 'b', platform: 'beos' }), /unknown platform/);
  assert.throws(() => planRestore(base, { restorePointId: 'b', current: { dirty: 'no' } }), TypeError);
});

test('serialization round-trip and JSON-in/out operations for AI API and recipes', () => {
  const json = stringifyRestorePoints(base);
  assert.deepEqual(parseRestorePoints(json), normalizeRestorePoints(base));
  assert.throws(() => parseRestorePoints('{oops'), /parse error/);
  assert.throws(() => parseRestorePoints('{}'), TypeError);
  assert.throws(() => parseRestorePoints(123), TypeError);
  assert.throws(() => stringifyRestorePoints('bad'), TypeError);
  assert.equal(runOperation('listRestorePoints', { points: base, query: 'cuts' }).length, 3);
  const added = runOperation('addRestorePoint', { points: base, point: rec('d', '2025-01-04T00:00:00Z'), limit: 2 });
  assert.deepEqual(added.points.map((p) => p.id), ['d', 'c', 'a']);
  const restored = runInstruction(JSON.stringify({
    op: 'planRestore', payload: { points: base, restorePointId: 'a', current: {} },
  }));
  assert.equal(restored.mustPreserve, true);
  assert.equal(runOperation('parseRestorePoints', { json }).length, 3);
  assert.throws(() => runOperation('nope', {}), /unknown operation/);
  assert.throws(() => runOperation('listRestorePoints', []), TypeError);
  assert.throws(() => runInstruction('[]'), TypeError);
  assert.throws(() => runInstruction('{bad'), /parse error/);
});

test('platform boundary and mac-first markers are exported', () => {
  assert.equal(DEFAULT_PLATFORM, 'darwin');
  assert.equal(DEFAULT_LIMIT, 10);
  assert.equal(PLATFORMS[DEFAULT_PLATFORM].status, 'primary: tested mac baseline');
  assert.equal(PLATFORMS.win32.join('root', 'x'), 'root\\x');
  assert.equal(PLATFORMS.linux.join('root', 'x'), 'root/x');
  assert.ok(MAC_ONLY.length > 0 && MAC_ONLY.every((entry) => typeof entry === 'string'));
});
