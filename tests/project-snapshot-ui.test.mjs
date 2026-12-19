import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SNAPSHOT_KIND,
  SNAPSHOT_NAME_MAX,
  SnapshotError,
  normalizeSnapshot,
  addSnapshot,
  sortSnapshots,
  groupSnapshotsByDate,
  renameSnapshot,
  togglePin,
  computeAutoCleanupCandidates,
  summarizeRestoreDiff,
  shouldAutoSnapshotBeforeRestore,
  createSnapshotState,
  selectRestorePoint,
  serializeState,
  deserializeState,
} from '../src/modules/project-snapshot-ui.mjs';

const base = (over = {}) => ({
  id: 's1',
  kind: 'manual',
  name: 'Snapshot 1',
  createdAt: Date.UTC(2025, 0, 2, 10),
  sizeBytes: 1024,
  pinned: false,
  ...over,
});
const throwsCode = (fn, code) => {
  assert.throws(fn, (e) => e instanceof SnapshotError && e.code === code);
};

test('normalizeSnapshot: 정상 입력과 ISO 시각 문자열을 정규화한다', () => {
  const snap = normalizeSnapshot(base({ createdAt: '2025-01-02T10:00:00.000Z', pinned: true }));
  assert.equal(snap.createdAt, Date.UTC(2025, 0, 2, 10));
  assert.equal(snap.pinned, true);
  assert.equal(snap.name, '  Snapshot 1 '.trim());
});

test('normalizeSnapshot: 잘못된 시각·크기·이름·종류·id를 거부한다', () => {
  for (const createdAt of [-1, NaN, 'not-a-date', 1.5]) throwsCode(() => normalizeSnapshot(base({ createdAt })), 'INVALID_TIME');
  for (const sizeBytes of [-1, 1.2, Infinity, '10']) throwsCode(() => normalizeSnapshot(base({ sizeBytes })), 'INVALID_SIZE');
  throwsCode(() => normalizeSnapshot(base({ name: '   ' })), 'INVALID_NAME');
  throwsCode(() => normalizeSnapshot(base({ name: 'x'.repeat(SNAPSHOT_NAME_MAX + 1) })), 'INVALID_NAME');
  throwsCode(() => normalizeSnapshot(base({ kind: 'other' })), 'INVALID_KIND');
  throwsCode(() => normalizeSnapshot(base({ id: ' ' })), 'INVALID_ID');
  throwsCode(() => normalizeSnapshot(base({ pinned: 'yes' })), 'INVALID_PINNED');
  throwsCode(() => normalizeSnapshot(null), 'INVALID_SNAPSHOT');
});

test('addSnapshot: 중복 id/이름(대소문자 무시)을 거부하고 원본을 변경하지 않는다', () => {
  const list = [normalizeSnapshot(base())];
  const next = addSnapshot(list, base({ id: 's2', name: 'Second' }));
  assert.equal(list.length, 1);
  assert.equal(next.length, 2);
  throwsCode(() => addSnapshot(list, base({ id: 's1', name: 'Other' })), 'DUPLICATE_ID');
  throwsCode(() => addSnapshot(list, base({ id: 's2', name: 'snapshot 1' })), 'DUPLICATE_NAME');
});

test('sortSnapshots: 최신순/오름차순/이름 정렬과 잘못된 정렬 옵션', () => {
  const a = normalizeSnapshot(base({ id: 'a', name: 'Alpha', createdAt: 100 }));
  const b = normalizeSnapshot(base({ id: 'b', name: 'beta', createdAt: 300 }));
  const c = normalizeSnapshot(base({ id: 'c', name: 'Gamma', createdAt: 200 }));
  assert.deepEqual(sortSnapshots([a, b, c]).map((s) => s.id), ['b', 'c', 'a']);
  assert.deepEqual(sortSnapshots([a, b, c], { direction: 'asc' }).map((s) => s.id), ['a', 'c', 'b']);
  assert.deepEqual(sortSnapshots([a, b, c], { by: 'name', direction: 'asc' }).map((s) => s.id), ['a', 'b', 'c']);
  assert.deepEqual(sortSnapshots([a, b, c], { by: 'sizeBytes' }).map((s) => s.id).length, 3);
  throwsCode(() => sortSnapshots([a], { by: 'unknown' }), 'INVALID_SORT');
  throwsCode(() => sortSnapshots([a], { direction: 'up' }), 'INVALID_SORT');
});

test('groupSnapshotsByDate: UTC 날짜별 그룹핑, 빈 목록은 빈 배열', () => {
  const s1 = normalizeSnapshot(base({ id: 's1', name: 'A', createdAt: Date.UTC(2025, 0, 2, 23) }));
  const s2 = normalizeSnapshot(base({ id: 's2', name: 'B', createdAt: Date.UTC(2025, 0, 2, 1) }));
  const s3 = normalizeSnapshot(base({ id: 's3', name: 'C', createdAt: Date.UTC(2025, 0, 1, 12) }));
  const groups = groupSnapshotsByDate([s1, s2, s3]);
  assert.deepEqual(groups.map((g) => g.date), ['2025-01-02', '2025-01-01']);
  assert.deepEqual(groups[0].snapshots.map((s) => s.id), ['s1', 's2']);
  assert.deepEqual(groupSnapshotsByDate([]), []);
});

test('renameSnapshot: 이름 변경, 공백 제거, 중복·없는 id·빈 이름 거부', () => {
  const list = [normalizeSnapshot(base({ id: 's1', name: 'One' })), normalizeSnapshot(base({ id: 's2', name: 'Two' }))];
  const renamed = renameSnapshot(list, 's1', '  New Name  ');
  assert.equal(renamed[0].name, 'New Name');
  assert.equal(list[0].name, 'One');
  throwsCode(() => renameSnapshot(list, 's1', 'two'), 'DUPLICATE_NAME');
  assert.equal(renameSnapshot(list, 's1', 'one').length, 2); // 자기 이름 유지 허용
  throwsCode(() => renameSnapshot(list, 'missing', 'X'), 'NOT_FOUND');
  throwsCode(() => renameSnapshot(list, 's1', '  '), 'INVALID_NAME');
});

test('togglePin: 토글·명시값 설정·없는 id 거부', () => {
  const list = [normalizeSnapshot(base({ id: 's1' }))];
  const pinned = togglePin(list, 's1');
  assert.equal(pinned[0].pinned, true);
  assert.equal(list[0].pinned, false);
  assert.equal(togglePin(pinned, 's1')[0].pinned, false);
  assert.equal(togglePin(list, 's1', true)[0].pinned, true);
  throwsCode(() => togglePin(list, 'missing'), 'NOT_FOUND');
  throwsCode(() => togglePin(list, 's1', 'yes'), 'INVALID_PINNED');
});

test('computeAutoCleanupCandidates: 고정 제외, 오래된 자동부터 상한 초과분만 후보', () => {
  const list = [
    normalizeSnapshot(base({ id: 'm1', kind: 'manual', name: 'M1', createdAt: 1 })),
    normalizeSnapshot(base({ id: 'a1', kind: 'auto', name: 'A1', createdAt: 10 })),
    normalizeSnapshot(base({ id: 'a2', kind: 'auto', name: 'A2', createdAt: 20, pinned: true })),
    normalizeSnapshot(base({ id: 'a3', kind: 'auto', name: 'A3', createdAt: 30 })),
    normalizeSnapshot(base({ id: 'a4', kind: 'auto', name: 'A4', createdAt: 40 })),
  ];
  const res = computeAutoCleanupCandidates(list, { maxAutoSnapshots: 1 });
  assert.deepEqual(res.removeCandidates.map((s) => s.id), ['a1', 'a3']);
  assert.deepEqual(res.keep.map((s) => s.id), ['m1', 'a2', 'a4']);
  const zero = computeAutoCleanupCandidates(list, { maxAutoSnapshots: 0 });
  assert.deepEqual(zero.removeCandidates.map((s) => s.id), ['a1', 'a3', 'a4']);
  assert.deepEqual(computeAutoCleanupCandidates([], { maxAutoSnapshots: 2 }).removeCandidates, []);
  throwsCode(() => computeAutoCleanupCandidates(list, { maxAutoSnapshots: -1 }), 'INVALID_LIMIT');
  throwsCode(() => computeAutoCleanupCandidates(list, {}), 'INVALID_LIMIT');
});

test('summarizeRestoreDiff: current - target 부호와 변경 여부', () => {
  const diff = summarizeRestoreDiff({ clipCount: 10, durationMs: 5000 }, { clipCount: 12, durationMs: 4000 });
  assert.deepEqual(diff, { clipCountDelta: 2, durationMsDelta: -1000, hasChanges: true });
  const same = summarizeRestoreDiff({ clipCount: 3, durationMs: 100 }, { clipCount: 3, durationMs: 100 });
  assert.equal(same.hasChanges, false);
  throwsCode(() => summarizeRestoreDiff({ clipCount: -1, durationMs: 0 }, { clipCount: 0, durationMs: 0 }), 'INVALID_STATS');
  throwsCode(() => summarizeRestoreDiff({ clipCount: 0, durationMs: 0 }, null), 'INVALID_STATS');
});

test('shouldAutoSnapshotBeforeRestore: 변경/비활성/쿨다운 판정', () => {
  assert.deepEqual(
    shouldAutoSnapshotBeforeRestore({ hasChanges: true }),
    { required: true, reason: 'changed' },
  );
  assert.deepEqual(
    shouldAutoSnapshotBeforeRestore({ hasChanges: false }),
    { required: false, reason: 'no-changes' },
  );
  assert.deepEqual(
    shouldAutoSnapshotBeforeRestore({ hasChanges: true, enabled: false }),
    { required: false, reason: 'disabled' },
  );
  assert.deepEqual(
    shouldAutoSnapshotBeforeRestore({ hasChanges: true, lastAutoSnapshotAt: 1000, now: 1500, cooldownMs: 1000 }),
    { required: false, reason: 'cooldown' },
  );
  assert.deepEqual(
    shouldAutoSnapshotBeforeRestore({ hasChanges: true, lastAutoSnapshotAt: 1000, now: 2000, cooldownMs: 1000 }),
    { required: true, reason: 'changed' },
  );
  throwsCode(() => shouldAutoSnapshotBeforeRestore({ hasChanges: 'yes' }), 'INVALID_INPUT');
  throwsCode(() => shouldAutoSnapshotBeforeRestore({ hasChanges: true, cooldownMs: -1 }), 'INVALID_INPUT');
});

test('selectRestorePoint: 미리보기 상태 생성, 선택 해제, 없는 id 거부', () => {
  const state = createSnapshotState([base({ id: 's1', name: 'Point 1', stats: { clipCount: 5, durationMs: 2000 } })]);
  const next = selectRestorePoint(state, 's1', { clipCount: 7, durationMs: 2500 }, { now: 5000 });
  assert.equal(state.selectedId, null);
  assert.equal(next.selectedId, 's1');
  assert.equal(next.restorePreview.snapshotId, 's1');

  assert.equal(next.restorePreview.snapshotName, 'Point 1');
  assert.deepEqual(next.restorePreview.diff, { clipCountDelta: 2, durationMsDelta: 500, hasChanges: true });
  assert.equal(next.restorePreview.autoSnapshot.required, true);
  const viaOption = selectRestorePoint(state, 's1', { clipCount: 5, durationMs: 2000 }, {
    targetStats: { clipCount: 5, durationMs: 2000 },
  });
  assert.equal(viaOption.restorePreview.autoSnapshot.required, false);
  const cleared = selectRestorePoint(next, null, { clipCount: 0, durationMs: 0 });
  assert.deepEqual([cleared.selectedId, cleared.restorePreview], [null, null]);
  throwsCode(() => selectRestorePoint(state, 'missing', { clipCount: 0, durationMs: 0 }), 'NOT_FOUND');
});

test('serializeState/deserializeState: 왕복 보존과 손상 입력 거부', () => {
  const empty = createSnapshotState([]);
  assert.deepEqual(deserializeState(serializeState(empty)), empty);
  const state = createSnapshotState([base({ id: 's1', stats: { clipCount: 2, durationMs: 100 } })]);
  const selected = selectRestorePoint(state, 's1', { clipCount: 4, durationMs: 300 });
  const json = serializeState(selected);
  assert.deepEqual(deserializeState(json), selected);
  throwsCode(() => deserializeState('{bad'), 'INVALID_JSON');
  throwsCode(() => deserializeState(JSON.stringify({ version: 99, snapshots: [] })), 'INVALID_VERSION');
  throwsCode(
    () => deserializeState(JSON.stringify({ version: 1, snapshots: [], selectedId: 'ghost' })),
    'NOT_FOUND',
  );
  throwsCode(
    () => deserializeState(JSON.stringify({ version: 1, snapshots: [], selectedId: null, restorePreview: {} })),
    'INVALID_STATE',
  );
  throwsCode(
    () => deserializeState(JSON.stringify({ version: 1, snapshots: [base({ sizeBytes: -5 })] })),
    'INVALID_SIZE',
  );
  assert.equal(SNAPSHOT_KIND.AUTO, 'auto');
});
