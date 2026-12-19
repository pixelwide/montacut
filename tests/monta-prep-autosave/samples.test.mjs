import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRecoveryPlan } from '../../src/modules/monta-prep-autosave/scripts/autosave/planner.mjs';
import { REASON, STATUS } from '../../src/modules/monta-prep-autosave/scripts/autosave/constants.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const samplesDir = path.resolve(here, '..', '..', 'src/modules/monta-prep-autosave', 'samples', 'autosave');

function loadSample(name) {
  return JSON.parse(fs.readFileSync(path.join(samplesDir, name), 'utf8'));
}

function planSample(name) {
  return buildRecoveryPlan(loadSample(name));
}

test('합성 샘플이 최소 8건 존재하고 모두 유효한 JSON이다', () => {
  const files = fs.readdirSync(samplesDir).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 8, `샘플 수: ${files.length}`);
  for (const file of files) {
    assert.doesNotThrow(() => loadSample(file), `${file} JSON 파싱 실패`);
  }
});

test('샘플: normal은 통과하고 최신 정상본을 추천한다', () => {
  const plan = planSample('normal.json');
  assert.equal(plan.status, STATUS.PASS);
  assert.equal(plan.summary.recommendedId, 'normal-003');
  assert.equal(plan.excluded.length, 0);
  assert.equal(plan.warnings.length, 0);
});

test('샘플: latest-corrupt-fallback은 최신 손상 후 차순위를 추천한다', () => {
  const plan = planSample('latest-corrupt-fallback.json');
  assert.equal(plan.status, STATUS.WARNING);
  assert.equal(plan.summary.recommendedId, 'fallback-002');
  assert.equal(plan.excluded.length, 1);
  assert.ok(plan.excluded[0].codes.includes(REASON.CHECKSUM_MISMATCH));
});

test('샘플: all-corrupt는 추천 없음과 오류 상태다', () => {
  const plan = planSample('all-corrupt.json');
  assert.equal(plan.status, STATUS.ERROR);
  assert.equal(plan.recommended, null);
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.excluded.length, 3);
});

test('샘플: schema-incompatible은 비호환 스냅샷을 제외한다', () => {
  const plan = planSample('schema-incompatible.json');
  assert.equal(plan.summary.recommendedId, 'schema-002');
  assert.deepEqual(plan.excluded[0].codes, [REASON.SCHEMA_INCOMPATIBLE]);
  assert.equal(plan.excluded[0].id, 'schema-003-future-schema');
});

test('샘플: revision-regression은 리비전 역행을 검출한다', () => {
  const plan = planSample('revision-regression.json');
  assert.equal(plan.anomalies.revisionRegressions.length, 1);
  assert.equal(plan.anomalies.revisionRegressions[0].id, 'rev-003-regressed');
  assert.equal(plan.candidates.length, 3);
});

test('샘플: retention-thinning은 최근 2개 유지와 간격 솎기를 적용한다', () => {
  const plan = planSample('retention-thinning.json');
  assert.deepEqual(
    plan.retention.keep.map((e) => e.id).sort(),
    ['ret-001', 'ret-002', 'ret-005', 'ret-006'],
  );
  assert.deepEqual(
    plan.retention.delete.map((e) => e.id).sort(),
    ['ret-003', 'ret-004'],
  );
});

test('샘플: empty-list는 빈 목록 알림과 오류 상태다', () => {
  const plan = planSample('empty-list.json');
  assert.equal(plan.status, STATUS.ERROR);
  assert.equal(plan.summary.total, 0);
  assert.equal(plan.notices[0].code, REASON.EMPTY_LIST);
});

test('샘플: manual-save-newer는 오래된 자동저장 경고를 낸다', () => {
  const plan = planSample('manual-save-newer.json');
  assert.equal(plan.summary.manualSave.manualSaveIsNewerThanRecommended, true);
  assert.equal(plan.summary.manualSave.olderCandidateCount, 2);
  assert.ok(
    plan.warnings.every((w) => w.code === REASON.OLDER_THAN_MANUAL),
  );
});

test('샘플: time-regression은 시각 역행을 검출한다', () => {
  const plan = planSample('time-regression.json');
  assert.equal(plan.anomalies.timeRegressions.length, 1);
  assert.equal(plan.anomalies.timeRegressions[0].id, 'time-003-regressed');
});

test('샘플: missing-media는 미디어 누락 스냅샷을 제외한다', () => {
  const plan = planSample('missing-media.json');
  assert.equal(plan.summary.recommendedId, 'media-002');
  assert.deepEqual(plan.excluded[0].codes, [REASON.MEDIA_MISSING]);
  assert.equal(plan.excluded[0].id, 'media-003-missing-media');
});

test('모든 샘플에서 추천 후보는 항상 1순위이며 제외 스냅샷과 겹치지 않는다', () => {
  const files = fs.readdirSync(samplesDir).filter((f) => f.endsWith('.json'));
  for (const file of files) {
    const plan = buildRecoveryPlan(loadSample(file));
    if (plan.recommended) {
      assert.equal(plan.recommended.rank, 1, file);
      assert.equal(plan.recommended.id, plan.candidates[0].id, file);
      const excludedIds = new Set(plan.excluded.map((e) => e.id));
      assert.equal(excludedIds.has(plan.recommended.id), false, file);
    } else {
      assert.equal(plan.status, STATUS.ERROR, file);
    }
  }
});
