import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeInput } from '../../src/modules/monta-prep-autosave/scripts/autosave/validate.mjs';
import { evaluateSnapshots, parseIsoTimestamp } from '../../src/modules/monta-prep-autosave/scripts/autosave/integrity.mjs';
import { REASON } from '../../src/modules/monta-prep-autosave/scripts/autosave/constants.mjs';
import { snap, at } from '../../src/modules/monta-prep-autosave/helpers/fixtures.mjs';

function evaluate(snapshots, options = {}) {
  return evaluateSnapshots(normalizeInput({ snapshots, ...options }));
}

test('정상 스냅샷은 제외 코드와 경고가 없다', () => {
  const [result] = evaluate([snap()]);
  assert.equal(result.healthy, true);
  assert.deepEqual(result.exclusionCodes, []);
  assert.deepEqual(result.warnings, []);
});

test('체크섬 불일치는 제외 사유가 된다', () => {
  const [result] = evaluate([snap({ checksumMatches: false })]);
  assert.equal(result.healthy, false);
  assert.deepEqual(result.exclusionCodes, [REASON.CHECKSUM_MISMATCH]);
});

test('지원하지 않는 스키마 버전은 제외 사유가 된다', () => {
  const [result] = evaluate([snap({ schemaVersion: 3 })]);
  assert.equal(result.healthy, false);
  assert.ok(result.exclusionCodes.includes(REASON.SCHEMA_INCOMPATIBLE));
  assert.match(result.exclusionMessages.join(' '), /스키마 버전 3/);
});

test('사용자 지정 지원 스키마 버전 목록을 적용한다', () => {
  const [result] = evaluate([snap({ schemaVersion: 2 })], {
    supportedSchemaVersions: [3],
  });
  assert.ok(result.exclusionCodes.includes(REASON.SCHEMA_INCOMPATIBLE));
});

test('corrupted 플래그는 구조 손상으로 제외된다', () => {
  const [result] = evaluate([snap({ corrupted: true })]);
  assert.equal(result.healthy, false);
  assert.deepEqual(result.exclusionCodes, [REASON.STRUCTURE_CORRUPT]);
  assert.match(result.exclusionMessages.join(' '), /corrupted/);
});

test('sizeBytes가 0이면 구조 손상으로 제외된다', () => {
  const [result] = evaluate([snap({ sizeBytes: 0 })]);
  assert.ok(result.exclusionCodes.includes(REASON.STRUCTURE_CORRUPT));
});

test('sizeBytes가 음수이면 구조 손상으로 제외된다', () => {
  const [result] = evaluate([snap({ sizeBytes: -5 })]);
  assert.ok(result.exclusionCodes.includes(REASON.STRUCTURE_CORRUPT));
});

test('id가 없으면 대체 ID를 만들고 구조 손상으로 제외된다', () => {
  const [result] = evaluate([snap({ id: '' })]);
  assert.equal(result.id, '스냅샷_1');
  assert.ok(result.exclusionCodes.includes(REASON.STRUCTURE_CORRUPT));
});

test('createdAt 형식이 잘못되면 구조 손상으로 제외된다', () => {
  const [result] = evaluate([snap({ createdAt: '2026/12/16 10:00' })]);
  assert.ok(result.exclusionCodes.includes(REASON.STRUCTURE_CORRUPT));
  assert.equal(result.createdAtMs, null);
});

test('날짜만 있는 createdAt은 ISO 8601 시각으로 거부한다', () => {
  assert.equal(parseIsoTimestamp('2026-12-16'), null);
  assert.notEqual(parseIsoTimestamp('2026-12-16T10:00:00Z'), null);
  assert.notEqual(parseIsoTimestamp('2026-12-16T10:00:00.123+09:00'), null);
});

test('missingMediaCount가 referencedMediaCount보다 크면 구조 손상이다', () => {
  const [result] = evaluate([
    snap({ referencedMediaCount: 2, missingMediaCount: 3 }),
  ]);
  assert.ok(result.exclusionCodes.includes(REASON.STRUCTURE_CORRUPT));
  assert.ok(result.exclusionCodes.includes(REASON.MEDIA_MISSING));
});

test('참조 미디어 누락은 미디어 누락 사유로 제외된다', () => {
  const [result] = evaluate([
    snap({ referencedMediaCount: 4, missingMediaCount: 1 }),
  ]);
  assert.deepEqual(result.exclusionCodes, [REASON.MEDIA_MISSING]);
});

test('미디어 누락이 0이면 정상이다', () => {
  const [result] = evaluate([
    snap({ referencedMediaCount: 4, missingMediaCount: 0 }),
  ]);
  assert.equal(result.healthy, true);
});

test('여러 제외 사유가 함께 누적된다', () => {
  const [result] = evaluate([
    snap({
      checksumMatches: false,
      schemaVersion: 9,
      referencedMediaCount: 1,
      missingMediaCount: 1,
    }),
  ]);
  assert.deepEqual(result.exclusionCodes, [
    REASON.CHECKSUM_MISMATCH,
    REASON.SCHEMA_INCOMPATIBLE,
    REASON.MEDIA_MISSING,
  ]);
});

test('checksumMatches가 불리언이 아니면 구조 손상이다', () => {
  const [result] = evaluate([snap({ checksumMatches: 'yes' })]);
  assert.ok(result.exclusionCodes.includes(REASON.STRUCTURE_CORRUPT));
});

test('객체가 아닌 스냅샷 항목도 구조 손상으로 보고한다', () => {
  const [result] = evaluate([null]);
  assert.equal(result.id, '스냅샷_1');
  assert.ok(result.exclusionCodes.includes(REASON.STRUCTURE_CORRUPT));
});

test('입력 순서 기준 리비전 역행을 경고로 검출한다', () => {
  const results = evaluate([
    snap({ id: 'a', createdAt: at(0), projectRevision: 5 }),
    snap({ id: 'b', createdAt: at(10), projectRevision: 7 }),
    snap({ id: 'c', createdAt: at(20), projectRevision: 6 }),
  ]);
  assert.equal(results[2].healthy, true);
  assert.deepEqual(
    results[2].warnings.map((w) => w.code),
    [REASON.REVISION_REGRESSION],
  );
});

test('입력 순서 기준 시각 역행을 경고로 검출한다', () => {
  const results = evaluate([
    snap({ id: 'a', createdAt: at(0), projectRevision: 5 }),
    snap({ id: 'b', createdAt: at(20), projectRevision: 6 }),
    snap({ id: 'c', createdAt: at(10), projectRevision: 7 }),
  ]);
  assert.deepEqual(
    results[2].warnings.map((w) => w.code),
    [REASON.TIME_REGRESSION],
  );
});

test('같은 시각과 같은 리비전은 역행 경고가 없다', () => {
  const results = evaluate([
    snap({ id: 'a', createdAt: at(0), projectRevision: 5 }),
    snap({ id: 'b', createdAt: at(0), projectRevision: 5 }),
  ]);
  assert.deepEqual(results[0].warnings, []);
  assert.deepEqual(results[1].warnings, []);
});

test('리비전이 수동 저장 리비전보다 낮으면 경고한다', () => {
  const [result] = evaluate([snap({ projectRevision: 4 })], {
    lastManualSaveRevision: 5,
  });
  assert.deepEqual(result.warnings.map((w) => w.code), [REASON.OLDER_THAN_MANUAL]);
  assert.equal(result.healthy, true);
});

test('리비전이 수동 저장 리비전과 같으면 경고하지 않는다', () => {
  const [result] = evaluate([snap({ projectRevision: 5 })], {
    lastManualSaveRevision: 5,
  });
  assert.deepEqual(result.warnings, []);
});

test('스냅샷별 수동 저장 리비전이 전역 값을 덮어쓴다', () => {
  const [result] = evaluate(
    [snap({ projectRevision: 6, lastManualSaveRevision: 10 })],
    { lastManualSaveRevision: 5 },
  );
  assert.deepEqual(result.warnings.map((w) => w.code), [REASON.OLDER_THAN_MANUAL]);
});

test('중복 ID는 뒤쪽 스냅샷에 경고를 추가한다', () => {
  const results = evaluate([
    snap({ id: 'dup', createdAt: at(0), projectRevision: 1 }),
    snap({ id: 'dup', createdAt: at(10), projectRevision: 2 }),
  ]);
  assert.deepEqual(results[0].warnings, []);
  assert.deepEqual(results[1].warnings.map((w) => w.code), [REASON.DUPLICATE_ID]);
  assert.equal(results[1].healthy, true);
});
