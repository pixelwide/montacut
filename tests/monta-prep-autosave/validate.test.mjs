import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeInput } from '../../src/modules/monta-prep-autosave/scripts/autosave/validate.mjs';
import { snap } from '../../src/modules/monta-prep-autosave/helpers/fixtures.mjs';

test('배열 입력은 기본 정책과 기본 지원 스키마 버전으로 정규화된다', () => {
  const normalized = normalizeInput([snap()]);
  assert.deepEqual(normalized.policy, { keepRecent: 5, minIntervalMinutes: 30 });
  assert.deepEqual(normalized.supportedSchemaVersions, [1, 2]);
  assert.equal(normalized.lastManualSaveRevision, null);
  assert.equal(normalized.projectId, null);
  assert.equal(normalized.snapshots.length, 1);
});

test('객체 입력의 정책·스키마·수동 저장 리비전·프로젝트 ID를 반영한다', () => {
  const normalized = normalizeInput({
    projectId: 'p-1',
    lastManualSaveRevision: 7,
    supportedSchemaVersions: [1, 2, 3],
    policy: { keepRecent: 3, minIntervalMinutes: 15 },
    snapshots: [snap()],
  });
  assert.equal(normalized.projectId, 'p-1');
  assert.equal(normalized.lastManualSaveRevision, 7);
  assert.deepEqual(normalized.supportedSchemaVersions, [1, 2, 3]);
  assert.deepEqual(normalized.policy, { keepRecent: 3, minIntervalMinutes: 15 });
});

test('원본 스냅샷 배열을 변형하지 않는다', () => {
  const input = [snap()];
  const normalized = normalizeInput(input);
  assert.notEqual(normalized.snapshots, input);
  assert.equal(input.length, 1);
});

test('지원 스키마 버전의 중복을 제거한다', () => {
  const normalized = normalizeInput({
    supportedSchemaVersions: [2, 2, 1, 2],
    snapshots: [],
  });
  assert.deepEqual(normalized.supportedSchemaVersions, [2, 1]);
});

test('배열도 객체도 아닌 입력은 예외를 던진다', () => {
  assert.throws(() => normalizeInput('nope'), /입력은 스냅샷 배열/);
  assert.throws(() => normalizeInput(42), /입력은 스냅샷 배열/);
  assert.throws(() => normalizeInput(null), /입력은 스냅샷 배열/);
});

test('snapshots 배열이 없는 객체는 예외를 던진다', () => {
  assert.throws(() => normalizeInput({}), /snapshots 배열이 필요/);
  assert.throws(() => normalizeInput({ snapshots: 'x' }), /snapshots 배열이 필요/);
});

test('policy가 객체가 아니면 예외를 던진다', () => {
  assert.throws(
    () => normalizeInput({ snapshots: [], policy: 'fast' }),
    /policy는 객체/,
  );
});

test('keepRecent가 1 미만이거나 정수가 아니면 예외를 던진다', () => {
  assert.throws(
    () => normalizeInput({ snapshots: [], policy: { keepRecent: 0 } }),
    /keepRecent는 1 이상의 정수/,
  );
  assert.throws(
    () => normalizeInput({ snapshots: [], policy: { keepRecent: 1.5 } }),
    /keepRecent는 1 이상의 정수/,
  );
});

test('minIntervalMinutes가 음수이거나 숫자가 아니면 예외를 던진다', () => {
  assert.throws(
    () => normalizeInput({ snapshots: [], policy: { minIntervalMinutes: -1 } }),
    /minIntervalMinutes는 0 이상/,
  );
  assert.throws(
    () => normalizeInput({ snapshots: [], policy: { minIntervalMinutes: '30' } }),
    /minIntervalMinutes는 0 이상/,
  );
  assert.throws(
    () => normalizeInput({ snapshots: [], policy: { minIntervalMinutes: Infinity } }),
    /minIntervalMinutes는 0 이상/,
  );
});

test('supportedSchemaVersions가 비어 있거나 정수가 아니면 예외를 던진다', () => {
  assert.throws(
    () => normalizeInput({ snapshots: [], supportedSchemaVersions: [] }),
    /비어 있지 않은 정수 배열/,
  );
  assert.throws(
    () => normalizeInput({ snapshots: [], supportedSchemaVersions: [1, '2'] }),
    /1 이상의 정수/,
  );
  assert.throws(
    () => normalizeInput({ snapshots: [], supportedSchemaVersions: [0] }),
    /1 이상의 정수/,
  );
});

test('lastManualSaveRevision은 음수·소수·문자열을 거부하고 null을 허용한다', () => {
  assert.throws(
    () => normalizeInput({ snapshots: [], lastManualSaveRevision: -1 }),
    /lastManualSaveRevision/,
  );
  assert.throws(
    () => normalizeInput({ snapshots: [], lastManualSaveRevision: 2.5 }),
    /lastManualSaveRevision/,
  );
  assert.throws(
    () => normalizeInput({ snapshots: [], lastManualSaveRevision: '3' }),
    /lastManualSaveRevision/,
  );
  assert.equal(
    normalizeInput({ snapshots: [], lastManualSaveRevision: null })
      .lastManualSaveRevision,
    null,
  );
  assert.equal(
    normalizeInput({ snapshots: [], lastManualSaveRevision: 0 })
      .lastManualSaveRevision,
    0,
  );
});

test('projectId가 문자열이 아니면 예외를 던진다', () => {
  assert.throws(
    () => normalizeInput({ projectId: 123, snapshots: [] }),
    /projectId는 문자열/,
  );
});
