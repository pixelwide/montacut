import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAC_ONLY,
  PLATFORMS,
  normalizeSnapshots,
  parseSnapshots,
  planPrune,
  planRestore,
  runInstruction,
  runOperation,
  stringifySnapshots,
} from '../src/modules/monta-project-backup-restore-ui-prep.mjs';

const base = [
  { id: 's1', createdAt: '2025-01-01T00:00:00Z', reason: 'manual', sizeBytes: 100, clipCount: 2, pinned: false },
  { id: 's2', createdAt: '2025-01-03T00:00:00Z', reason: 'auto', sizeBytes: 300, clipCount: 5, pinned: false },
  { id: 's3', createdAt: '2025-01-02T00:00:00Z', reason: 'manual', sizeBytes: 200, clipCount: 3, pinned: false },
];

test('sorts newest first and does not mutate input', () => {
  const copy = structuredClone(base);
  const result = normalizeSnapshots(base);
  assert.deepEqual(result.map((s) => s.id), ['s2', 's3', 's1']);
  assert.deepEqual(base, copy);
});

test('merges snapshots at the same instant across timezone offsets', () => {
  const merged = normalizeSnapshots([
    { id: 'b', createdAt: '2025-02-01T09:00:00+09:00', reason: 'auto', sizeBytes: 10, clipCount: 1, pinned: false },
    { id: 'a', createdAt: '2025-02-01T00:00:00Z', reason: 'manual', sizeBytes: 50, clipCount: 4, pinned: true },
  ]);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0], {
    id: 'a',
    createdAt: '2025-02-01T00:00:00.000Z',
    reason: 'manual',
    sizeBytes: 50,
    clipCount: 4,
    pinned: true,
  });
});

test('rejects malformed snapshots and non-arrays', () => {
  assert.throws(() => normalizeSnapshots('nope'), /snapshots must be an array/);
  const bad = [
    [{ ...base[0], id: '' }, /id/],
    [{ ...base[0], createdAt: '2025-01-01' }, /createdAt/],
    [{ ...base[0], reason: '  ' }, /reason/],
    [{ ...base[0], sizeBytes: -1 }, /sizeBytes/],
    [{ ...base[0], clipCount: 1.5 }, /clipCount/],
    [{ ...base[0], pinned: 'yes' }, /pinned/],
  ];
  for (const [snapshot, pattern] of bad) assert.throws(() => normalizeSnapshots([snapshot]), pattern);
});

test('plans prune candidates excluding pinned snapshots', () => {
  const pinnedOld = { ...base[0], id: 'pin', createdAt: '2024-12-31T00:00:00Z', pinned: true };
  const snapshots = [...base, pinnedOld];
  const plan = planPrune(snapshots, { keep: 1 });
  assert.deepEqual(plan.retained.map((s) => s.id), ['s2', 'pin']);
  assert.deepEqual(plan.removeCandidateIds, ['s1', 's3']);
  assert.equal(plan.removeCandidates[0].createdAt, '2025-01-01T00:00:00.000Z');
  assert.equal(plan.retainedCount, 2);
  assert.equal(plan.keep, 1);
  assert.equal(planPrune(base, { keep: 0 }).removeCandidateIds.length, 3);
  assert.equal(planPrune(base, { keep: 9 }).removeCandidates.length, 0);
  assert.throws(() => planPrune(base, { keep: -1 }), /keep/);
  assert.throws(() => planPrune(base, { keep: 1.2 }), /keep/);
});

test('builds pre-restore backup command before restore command', () => {
  const plan = planRestore(base, { snapshotId: 's3' });
  assert.equal(plan.platform, 'darwin');
  assert.equal(plan.commands.length, 2);
  assert.equal(plan.preBackupCommand, plan.commands[0]);
  assert.equal(plan.restoreCommand, plan.commands[1]);
  assert.match(plan.preBackupCommand, /monta project backup --reason 'auto-before-restore:s3' --tag pre-restore/);
  assert.match(plan.restoreCommand, /monta project restore --snapshot 's3'/);
  assert.deepEqual(plan.target, normalizeSnapshots(base)[1]);
  assert.match(planRestore(base, { snapshotId: 's1', preBackupReason: "it's safe" }).preBackupCommand, /'it'\\''s safe'/);
  assert.match(planRestore(base, { snapshotId: 's1', platform: 'win32' }).restoreCommand, /"s1"/);
  assert.throws(() => planRestore(base, { snapshotId: 'missing' }), /not found/);
  assert.throws(() => planRestore(base, { snapshotId: 's1', platform: 'amiga' }), /platform/);
  assert.throws(() => planRestore(base, {}), /snapshotId/);
});

test('serializes and parses snapshots with validation', () => {
  const json = stringifySnapshots(base);
  assert.deepEqual(parseSnapshots(json), normalizeSnapshots(base));
  assert.throws(() => parseSnapshots('{bad'), /json parse/);
  assert.throws(() => parseSnapshots('{}'), /snapshots must be an array/);
  assert.throws(() => parseSnapshots(123), /json must be a string/);
  const plan = planRestore(base, { snapshotId: 's2' });
  assert.deepEqual(JSON.parse(JSON.stringify(plan)), plan);
});

test('drives the same operations from JSON instructions for AI and recipes', () => {
  const listed = runOperation('listSnapshots', { snapshots: base });
  assert.deepEqual(listed.map((s) => s.id), ['s2', 's3', 's1']);
  const pruned = runOperation('planPrune', { snapshots: base, keep: 2 });
  assert.deepEqual(pruned.removeCandidateIds, ['s1']);
  const restored = runInstruction(
    JSON.stringify({ op: 'planRestore', payload: { snapshots: base, snapshotId: 's1', platform: 'linux' } }),
  );
  assert.equal(restored.platform, 'linux');
  assert.equal(restored.commands[0], restored.preBackupCommand);
  assert.throws(() => runOperation('explode', {}), /unknown operation/);
  assert.throws(() => runOperation('listSnapshots', []), /payload/);
  assert.throws(() => runInstruction('not json'), /instruction parse/);
});

test('exposes platform boundary and mac-only notes', () => {
  assert.deepEqual(Object.keys(PLATFORMS), ['darwin', 'linux', 'win32']);
  assert.equal(PLATFORMS.darwin.id, 'darwin');
  assert.ok(MAC_ONLY.length > 0);
  assert.notEqual(PLATFORMS.darwin.quote('x'), PLATFORMS.win32.quote('x'));
});
