import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeInput } from '../../src/modules/monta-prep-autosave/scripts/autosave/validate.mjs';
import { evaluateSnapshots } from '../../src/modules/monta-prep-autosave/scripts/autosave/integrity.mjs';
import { applyRetention } from '../../src/modules/monta-prep-autosave/scripts/autosave/retention.mjs';
import { REASON } from '../../src/modules/monta-prep-autosave/scripts/autosave/constants.mjs';
import { snap, at } from '../../src/modules/monta-prep-autosave/helpers/fixtures.mjs';

function retain(snapshots, policy, options = {}) {
  const normalized = normalizeInput({ snapshots, policy, ...options });
  const evaluated = evaluateSnapshots(normalized);
  return applyRetention(evaluated, normalized.policy);
}

function ids(entries) {
  return entries.map((e) => e.id).sort();
}

test('최근 keepRecent개 정상 스냅샷을 유지한다', () => {
  const result = retain(
    [
      snap({ id: 'a', createdAt: at(0), projectRevision: 1 }),
      snap({ id: 'b', createdAt: at(10), projectRevision: 2 }),
      snap({ id: 'c', createdAt: at(20), projectRevision: 3 }),
      snap({ id: 'd', createdAt: at(40), projectRevision: 4 }),
    ],
    { keepRecent: 2, minIntervalMinutes: 30 },
  );
  assert.deepEqual(ids(result.keep), ['c', 'd']);
  assert.ok(result.keep.every((e) => e.reasonCodes.includes(REASON.KEEP_RECENT)));
  assert.deepEqual(ids(result.delete), ['a', 'b']);
  assert.ok(result.delete.every((e) => e.reasonCodes.includes(REASON.DELETE_INTERVAL)));
});

test('최소 시간 간격 내 스냅샷을 삭제 후보로 분류한다', () => {
  const result = retain(
    [
      snap({ id: 'old', createdAt: at(0), projectRevision: 1 }),
      snap({ id: 'mid', createdAt: at(50), projectRevision: 2 }),
      snap({ id: 'recent', createdAt: at(60), projectRevision: 3 }),
    ],
    { keepRecent: 1, minIntervalMinutes: 30 },
  );
  assert.deepEqual(ids(result.keep), ['old', 'recent']);
  const deleted = result.delete.find((e) => e.id === 'mid');
  assert.ok(deleted.reasonCodes.includes(REASON.DELETE_INTERVAL));
});

test('최소 시간 간격과 정확히 같은 경계는 유지한다', () => {
  const result = retain(
    [
      snap({ id: 'boundary', createdAt: at(0), projectRevision: 1 }),
      snap({ id: 'latest', createdAt: at(30), projectRevision: 2 }),
    ],
    { keepRecent: 1, minIntervalMinutes: 30 },
  );
  assert.deepEqual(ids(result.keep), ['boundary', 'latest']);
  const kept = result.keep.find((e) => e.id === 'boundary');
  assert.ok(kept.reasonCodes.includes(REASON.KEEP_INTERVAL));
  assert.deepEqual(result.delete, []);
});

test('유지된 시간 간격 스냅샷이 다음 간격의 기준이 된다', () => {
  const result = retain(
    [
      snap({ id: 't0', createdAt: at(0), projectRevision: 1 }),
      snap({ id: 't25', createdAt: at(25), projectRevision: 2 }),
      snap({ id: 't55', createdAt: at(55), projectRevision: 3 }),
      snap({ id: 't80', createdAt: at(80), projectRevision: 4 }),
    ],
    { keepRecent: 1, minIntervalMinutes: 30 },
  );
  // latest=t80 keep recent; t55 diff 25 delete; t25 diff 55 keep; t0 diff 25 delete
  assert.deepEqual(ids(result.keep), ['t25', 't80']);
  assert.deepEqual(ids(result.delete), ['t0', 't55']);
});

test('무결성 오류 스냅샷은 항상 삭제 후보로 분류된다', () => {
  const result = retain(
    [
      snap({ id: 'bad', createdAt: at(0), checksumMatches: false }),
      snap({ id: 'good', createdAt: at(10) }),
    ],
    { keepRecent: 5, minIntervalMinutes: 30 },
  );
  assert.deepEqual(ids(result.keep), ['good']);
  const deleted = result.delete.find((e) => e.id === 'bad');
  assert.ok(deleted.reasonCodes.includes(REASON.DELETE_INVALID));
  assert.ok(deleted.reasonCodes.includes(REASON.CHECKSUM_MISMATCH));
});

test('빈 목록에서는 유지·삭제 목록이 모두 비어 있다', () => {
  const result = retain([], { keepRecent: 5, minIntervalMinutes: 30 });
  assert.deepEqual(result.keep, []);
  assert.deepEqual(result.delete, []);
  assert.deepEqual(result.policy, { keepRecent: 5, minIntervalMinutes: 30 });
});

test('minIntervalMinutes가 0이면 남은 정상 스냅샷을 모두 유지한다', () => {
  const result = retain(
    [
      snap({ id: 'a', createdAt: at(0) }),
      snap({ id: 'b', createdAt: at(1) }),
      snap({ id: 'c', createdAt: at(2) }),
    ],
    { keepRecent: 1, minIntervalMinutes: 0 },
  );
  assert.deepEqual(ids(result.keep), ['a', 'b', 'c']);
  assert.deepEqual(result.delete, []);
});

test('같은 생성 시각이면 리비전이 높은 스냅샷을 먼저 유지한다', () => {
  const result = retain(
    [
      snap({ id: 'low', createdAt: at(0), projectRevision: 3 }),
      snap({ id: 'high', createdAt: at(0), projectRevision: 8 }),
    ],
    { keepRecent: 1, minIntervalMinutes: 30 },
  );
  assert.deepEqual(ids(result.keep), ['high']);
  assert.deepEqual(ids(result.delete), ['low']);
});

test('모든 스냅샷은 유지 또는 삭제 중 정확히 한 번씩 나타난다', () => {
  const snapshots = [
    snap({ id: 'a', createdAt: at(0) }),
    snap({ id: 'b', createdAt: at(5), checksumMatches: false }),
    snap({ id: 'c', createdAt: at(60) }),
    snap({ id: 'd', createdAt: at(70), schemaVersion: 9 }),
  ];
  const result = retain(snapshots, { keepRecent: 1, minIntervalMinutes: 30 });
  const all = [...result.keep, ...result.delete].map((e) => e.id).sort();
  assert.deepEqual(all, ['a', 'b', 'c', 'd']);
});

test('보관 결정 항목에는 사유 코드와 사유 메시지가 있다', () => {
  const result = retain(
    [
      snap({ id: 'a', createdAt: at(0) }),
      snap({ id: 'b', createdAt: at(1) }),
      snap({ id: 'bad', createdAt: at(2), checksumMatches: false }),
    ],
    { keepRecent: 1, minIntervalMinutes: 30 },
  );
  for (const entry of [...result.keep, ...result.delete]) {
    assert.ok(entry.reasonCodes.length > 0);
    assert.ok(entry.reasonMessages.length > 0);
  }
});

test('정책 객체가 결과에 그대로 반영된다', () => {
  const policy = { keepRecent: 3, minIntervalMinutes: 45 };
  const result = retain([snap()], policy);
  assert.deepEqual(result.policy, policy);
  assert.notEqual(result.policy, policy);
});
