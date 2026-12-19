import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRecoveryPlan } from '../../src/modules/monta-prep-autosave/scripts/autosave/planner.mjs';
import { REASON, STATUS } from '../../src/modules/monta-prep-autosave/scripts/autosave/constants.mjs';
import { snap, at } from '../../src/modules/monta-prep-autosave/helpers/fixtures.mjs';

test('정상 스냅샷은 최신순으로 추천되고 전체 상태가 통과다', () => {
  const plan = buildRecoveryPlan({
    lastManualSaveRevision: 1,
    snapshots: [
      snap({ id: 'a', createdAt: at(0), projectRevision: 1 }),
      snap({ id: 'b', createdAt: at(10), projectRevision: 2 }),
      snap({ id: 'c', createdAt: at(20), projectRevision: 3 }),
    ],
  });
  assert.equal(plan.status, STATUS.PASS);
  assert.equal(plan.recommended.id, 'c');
  assert.equal(plan.candidates.length, 3);
  assert.deepEqual(plan.candidates.map((c) => c.rank), [1, 2, 3]);
  assert.ok(plan.candidates[0].reasonCodes.includes(REASON.LATEST_HEALTHY));
  assert.ok(plan.candidates[1].reasonCodes.includes(REASON.FALLBACK_HEALTHY));
});

test('최신 스냅샷이 손상되면 차순위 정상본을 복구 후보로 추천한다', () => {
  const plan = buildRecoveryPlan({
    snapshots: [
      snap({ id: 'ok-old', createdAt: at(0), projectRevision: 1 }),
      snap({ id: 'ok-mid', createdAt: at(10), projectRevision: 2 }),
      snap({
        id: 'bad-latest',
        createdAt: at(20),
        projectRevision: 3,
        checksumMatches: false,
      }),
    ],
  });
  assert.equal(plan.recommended.id, 'ok-mid');
  assert.equal(plan.status, STATUS.WARNING);
  assert.equal(plan.excluded.length, 1);
  assert.equal(plan.excluded[0].id, 'bad-latest');
  assert.ok(plan.excluded[0].codes.includes(REASON.CHECKSUM_MISMATCH));
  assert.equal(plan.summary.excludedCount, 1);
});

test('모든 스냅샷이 손상되면 추천이 없고 전체 상태가 오류다', () => {
  const plan = buildRecoveryPlan({
    snapshots: [
      snap({ id: 'a', checksumMatches: false }),
      snap({ id: 'b', schemaVersion: 99 }),
    ],
  });
  assert.equal(plan.status, STATUS.ERROR);
  assert.equal(plan.recommended, null);
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.excluded.length, 2);
});

test('스키마 비호환 스냅샷은 제외되고 사유 코드가 기록된다', () => {
  const plan = buildRecoveryPlan({
    supportedSchemaVersions: [1, 2],
    snapshots: [
      snap({ id: 'ok', schemaVersion: 2 }),
      snap({ id: 'future', createdAt: at(30), schemaVersion: 3 }),
    ],
  });
  assert.equal(plan.recommended.id, 'ok');
  assert.deepEqual(plan.excluded[0].codes, [REASON.SCHEMA_INCOMPATIBLE]);
});

test('리비전 역행은 경고와 이상 목록에 기록되며 후보에서 제외되지 않는다', () => {
  const plan = buildRecoveryPlan({
    snapshots: [
      snap({ id: 'a', createdAt: at(0), projectRevision: 5 }),
      snap({ id: 'b', createdAt: at(10), projectRevision: 7 }),
      snap({ id: 'c', createdAt: at(20), projectRevision: 6 }),
    ],
  });
  assert.equal(plan.candidates.length, 3);
  assert.equal(plan.anomalies.revisionRegressions.length, 1);
  assert.equal(plan.anomalies.revisionRegressions[0].id, 'c');
  assert.ok(
    plan.warnings.some(
      (w) => w.id === 'c' && w.code === REASON.REVISION_REGRESSION,
    ),
  );
});

test('시각 역행은 경고와 이상 목록에 기록된다', () => {
  const plan = buildRecoveryPlan({
    snapshots: [
      snap({ id: 'a', createdAt: at(0), projectRevision: 1 }),
      snap({ id: 'b', createdAt: at(20), projectRevision: 2 }),
      snap({ id: 'c', createdAt: at(10), projectRevision: 3 }),
    ],
  });
  assert.equal(plan.anomalies.timeRegressions.length, 1);
  assert.equal(plan.anomalies.timeRegressions[0].id, 'c');
  assert.ok(
    plan.warnings.some((w) => w.code === REASON.TIME_REGRESSION),
  );
});

test('보관 정책 적용 결과 유지와 삭제 후보가 사유와 함께 나뉜다', () => {
  const plan = buildRecoveryPlan({
    policy: { keepRecent: 2, minIntervalMinutes: 30 },
    snapshots: [
      snap({ id: 't0', createdAt: at(0), projectRevision: 1 }),
      snap({ id: 't10', createdAt: at(10), projectRevision: 2 }),
      snap({ id: 't20', createdAt: at(20), projectRevision: 3 }),
      snap({ id: 't50', createdAt: at(50), projectRevision: 4 }),
      snap({ id: 't60', createdAt: at(60), projectRevision: 5 }),
    ],
  });
  assert.deepEqual(
    plan.retention.keep.map((e) => e.id).sort(),
    ['t20', 't50', 't60'],
  );
  assert.deepEqual(plan.retention.delete.map((e) => e.id).sort(), ['t0', 't10']);
  for (const entry of plan.retention.delete) {
    assert.ok(entry.reasonCodes.includes(REASON.DELETE_INTERVAL));
  }
});

test('빈 목록은 빈_목록 알림과 오류 상태를 반환한다', () => {
  const plan = buildRecoveryPlan({ snapshots: [] });
  assert.equal(plan.status, STATUS.ERROR);
  assert.equal(plan.recommended, null);
  assert.equal(plan.summary.total, 0);
  assert.equal(plan.notices[0].code, REASON.EMPTY_LIST);
  assert.deepEqual(plan.retention.keep, []);
  assert.deepEqual(plan.retention.delete, []);
});

test('수동 저장이 최신이면 오래된 후보에 경고하고 요약에 표시한다', () => {
  const plan = buildRecoveryPlan({
    lastManualSaveRevision: 20,
    snapshots: [
      snap({ id: 'a', createdAt: at(0), projectRevision: 10 }),
      snap({ id: 'b', createdAt: at(10), projectRevision: 12 }),
    ],
  });
  assert.equal(plan.status, STATUS.WARNING);
  assert.equal(plan.summary.manualSave.lastManualSaveRevision, 20);
  assert.equal(plan.summary.manualSave.manualSaveIsNewerThanRecommended, true);
  assert.equal(plan.summary.manualSave.olderCandidateCount, 2);
  assert.equal(plan.warnings.length, 2);
  assert.ok(
    plan.warnings.every((w) => w.code === REASON.OLDER_THAN_MANUAL),
  );
});

test('수동 저장 리비전과 추천 후보 리비전이 같으면 최신으로 표시하지 않는다', () => {
  const plan = buildRecoveryPlan({
    lastManualSaveRevision: 12,
    snapshots: [snap({ id: 'a', createdAt: at(0), projectRevision: 12 })],
  });
  assert.equal(plan.summary.manualSave.manualSaveIsNewerThanRecommended, false);
  assert.equal(plan.summary.manualSave.olderCandidateCount, 0);
  assert.deepEqual(plan.warnings, []);
});

test('스냅샷별 분류가 통과·경고·오류 상태를 구분한다', () => {
  const plan = buildRecoveryPlan({
    lastManualSaveRevision: 5,
    snapshots: [
      snap({ id: 'pass', createdAt: at(0), projectRevision: 5 }),
      snap({ id: 'warn', createdAt: at(10), projectRevision: 4 }),
      snap({ id: 'error', createdAt: at(20), projectRevision: 6, checksumMatches: false }),
    ],
  });
  const byId = Object.fromEntries(
    plan.classifications.map((c) => [c.id, c.status]),
  );
  assert.equal(byId.pass, STATUS.PASS);
  assert.equal(byId.warn, STATUS.WARNING);
  assert.equal(byId.error, STATUS.ERROR);
});

test('같은 생성 시각 후보는 리비전 내림차순으로 순위를 정한다', () => {
  const plan = buildRecoveryPlan({
    snapshots: [
      snap({ id: 'low', createdAt: at(0), projectRevision: 1 }),
      snap({ id: 'high', createdAt: at(0), projectRevision: 9 }),
    ],
  });
  assert.equal(plan.recommended.id, 'high');
  assert.equal(plan.candidates[1].id, 'low');
});

test('추천 객체는 후보 1순위와 동일하다', () => {
  const plan = buildRecoveryPlan({
    snapshots: [snap({ id: 'only' })],
  });
  assert.deepEqual(plan.recommended, plan.candidates[0]);
});

test('요약 카운트가 목록 길이와 일치한다', () => {
  const plan = buildRecoveryPlan({
    snapshots: [
      snap({ id: 'a', createdAt: at(0) }),
      snap({ id: 'b', createdAt: at(10), checksumMatches: false }),
      snap({ id: 'c', createdAt: at(20), projectRevision: 0 }),
    ],
  });
  assert.equal(plan.summary.total, 3);
  assert.equal(plan.summary.healthyCount, 2);
  assert.equal(plan.summary.excludedCount, 1);
  assert.equal(plan.summary.candidateCount, 2);
  assert.equal(plan.summary.warningCount, plan.warnings.length);
});

test('미디어 누락 스냅샷은 후보에서 제외된다', () => {
  const plan = buildRecoveryPlan({
    snapshots: [
      snap({ id: 'ok', createdAt: at(0) }),
      snap({
        id: 'missing',
        createdAt: at(10),
        referencedMediaCount: 3,
        missingMediaCount: 1,
      }),
    ],
  });
  assert.deepEqual(plan.candidates.map((c) => c.id), ['ok']);
  assert.deepEqual(plan.excluded[0].codes, [REASON.MEDIA_MISSING]);
});

test('잘못된 최상위 입력은 예외를 던진다', () => {
  assert.throws(() => buildRecoveryPlan(null), /입력은 스냅샷 배열/);
  assert.throws(() => buildRecoveryPlan({ snapshots: [] , policy: { keepRecent: 0 } }), /keepRecent/);
});
