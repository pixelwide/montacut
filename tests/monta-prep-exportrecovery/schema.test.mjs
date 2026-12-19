import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ExportRecoveryValidationError,
  normalizePolicy,
  validateInput,
  validateJob,
  validatePolicy,
} from '../../src/modules/monta-prep-exportrecovery/scripts/export/recovery-schema.mjs';
import { makeChunk, makeJob, makePolicy } from '../../src/modules/monta-prep-exportrecovery/helpers/fixtures.mjs';

test('유효한 작업은 스키마 검증을 통과한다', () => {
  const result = validateJob(makeJob());
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
});

test('작업 ID가 비어 있으면 한국어 오류를 반환한다', () => {
  const result = validateJob(makeJob({ jobId: '  ' }));
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path === 'job.jobId'));
  assert.match(result.errors.find((e) => e.path === 'job.jobId').message, /작업 ID/);
});

test('전체 프레임 수가 0이면 오류를 반환한다', () => {
  const result = validateJob(makeJob({ totalFrames: 0 }));
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path === 'job.totalFrames'));
});

test('경과 시간이 음수이면 오류를 반환한다', () => {
  const result = validateJob(makeJob({ elapsedMs: -1 }));
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path === 'job.elapsedMs'));
});

test('구간 목록이 비어 있으면 오류를 반환한다', () => {
  const result = validateJob(makeJob({ chunks: [] }));
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path === 'job.chunks'));
});

test('구간 ID가 중복되면 오류를 반환한다', () => {
  const job = makeJob({
    chunks: [
      makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50 }),
      makeChunk({ chunkId: 'c1', startFrame: 50, endFrame: 100, checksum: 'sha256:c1' }),
    ],
  });
  const result = validateJob(job);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.message.includes("구간 ID 'c1'가 중복")));
});

test('끝 프레임이 시작 프레임보다 작거나 같으면 오류를 반환한다', () => {
  const job = makeJob({
    chunks: [makeChunk({ chunkId: 'c1', startFrame: 10, endFrame: 10 })],
  });
  const result = validateJob(job);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path === 'job.chunks[0].endFrame'));
});

test('허용되지 않은 구간 상태는 오류를 반환한다', () => {
  const job = makeJob({
    chunks: [makeChunk({ chunkId: 'c1', status: 'done' })],
  });
  const result = validateJob(job);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path === 'job.chunks[0].status'));
});

test('체크섬이 문자열도 null도 아니면 오류를 반환한다', () => {
  const job = makeJob({
    chunks: [makeChunk({ chunkId: 'c1', checksum: 123 })],
  });
  const result = validateJob(job);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path === 'job.chunks[0].checksum'));
});

test('시도 횟수가 음수이면 오류를 반환한다', () => {
  const job = makeJob({
    chunks: [makeChunk({ chunkId: 'c1', attempts: -1 })],
  });
  const result = validateJob(job);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path === 'job.chunks[0].attempts'));
});

test('체크섬 목록 값이 문자열이 아니면 오류를 반환한다', () => {
  const result = validateJob(makeJob({ checksumManifest: { c1: 42 } }));
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path === 'job.checksumManifest.c1'));
});

test('정책 최대 재시도가 음수이면 오류를 반환한다', () => {
  const result = validatePolicy(makePolicy({ maxRetries: -1 }));
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path === 'policy.maxRetries'));
});

test('정책 재사용 조건이 불리언이 아니면 오류를 반환한다', () => {
  const result = validatePolicy(
    makePolicy({ reuse: { requireTimelineHashMatch: 'yes' } }),
  );
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path === 'policy.reuse.requireTimelineHashMatch'));
});

test('완료 구간 비율 기준값이 1을 넘으면 오류를 반환한다', () => {
  const result = validatePolicy(makePolicy({ lowCompletionThreshold: 1.5 }));
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path === 'policy.lowCompletionThreshold'));
});

test('백오프 최댓값이 기본값보다 작으면 오류를 반환한다', () => {
  const result = validatePolicy(makePolicy({ backoffBaseSeconds: 30, backoffMaxSeconds: 10 }));
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path === 'policy.backoffMaxSeconds'));
});

test('반복 실패 기준 횟수가 0이면 오류를 반환한다', () => {
  const result = validatePolicy(makePolicy({ repeatFailureThreshold: 0 }));
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path === 'policy.repeatFailureThreshold'));
});

test('입력이 객체가 아니면 오류를 반환한다', () => {
  const result = validateInput(null);
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].path, 'input');
});

test('정책 누락 필드는 기본값으로 정규화된다', () => {
  const normalized = normalizePolicy({ maxRetries: 5 });
  assert.equal(normalized.maxRetries, 5);
  assert.equal(normalized.reuse.requireChecksum, true);
  assert.equal(normalized.lowCompletionThreshold, 0.5);
  assert.equal(normalized.backoffBaseSeconds, 15);
});

test('유효한 입력은 정규화된 job과 policy를 반환한다', () => {
  const job = makeJob({ failureCode: undefined, checksumManifest: undefined });
  const result = validateInput({ job, policy: undefined });
  assert.equal(result.valid, true);
  assert.equal(result.normalized.job.failureCode, null);
  assert.deepEqual(result.normalized.job.checksumManifest, {});
  assert.equal(result.normalized.policy.maxRetries, 2);
});

test('검증 오류 예외는 한국어 메시지와 errors 배열을 가진다', () => {
  const error = new ExportRecoveryValidationError([
    { path: 'job.jobId', message: '작업 ID는 비어 있지 않은 문자열이어야 합니다.' },
  ]);
  assert.match(error.message, /입력이 올바르지 않습니다/);
  assert.equal(error.errors.length, 1);
});
