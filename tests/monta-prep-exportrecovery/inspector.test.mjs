import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ExportRecoveryValidationError,
  inspectExport,
  renderMarkdownReport,
} from '../../src/modules/monta-prep-exportrecovery/scripts/export/recovery-index.mjs';
import { makeChunk, makeInput } from '../../src/modules/monta-prep-exportrecovery/helpers/fixtures.mjs';

function loadSample(name) {
  const path = fileURLToPath(new URL(`../../src/modules/monta-prep-exportrecovery/samples/${name}`, import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8'));
}

test('샘플 1: 부분 복구 가능 작업은 완료 구간을 재사용한다', () => {
  const result = inspectExport(loadSample('partial-recovery.json'));
  assert.equal(result.jobId, 'job-partial-001');
  assert.equal(result.planValid, true);
  assert.equal(result.verdict.recommendation, 'resume-partial');
  assert.equal(result.verdict.retryAllowed, true);
  assert.equal(result.verdict.blocked, false);
  assert.deepEqual(
    result.reusableChunks.map((chunk) => chunk.chunkId),
    ['c1', 'c2', 'c4'],
  );
  assert.deepEqual(
    result.rerenderChunks.map((chunk) => chunk.chunkId),
    ['c3'],
  );
  assert.equal(result.metrics.expectedRerenderFrames, 250);
  assert.equal(result.metrics.savingsRate, 0.75);
  assert.equal(result.nextBackoffSeconds, 15);
  assert.equal(result.findings.length, 0);
});

test('샘플 2: 해시 변경 작업은 완료 구간을 재사용하지 못하고 전체 재렌더한다', () => {
  const result = inspectExport(loadSample('hash-changed.json'));
  assert.equal(result.jobId, 'job-hash-changed-002');
  assert.equal(result.verdict.recommendation, 'full-rerender');
  assert.equal(result.reusableChunks.length, 0);
  assert.equal(result.rerenderChunks.length, 3);
  assert.equal(result.metrics.expectedRerenderFrames, 600);
  assert.equal(result.metrics.savingsRate, 0);
  const codes = result.findings.map((finding) => finding.code);
  assert.ok(codes.includes('HASH_TIMELINE_MISMATCH'));
  assert.ok(codes.includes('HASH_PRESET_MISMATCH'));
  assert.ok(result.findings.every((finding) => finding.severity === 'block'));
});

test('샘플 3: 재시도 초과 작업은 수동 개입을 권고한다', () => {
  const result = inspectExport(loadSample('retry-exceeded.json'));
  assert.equal(result.jobId, 'job-retry-exceeded-003');
  assert.equal(result.verdict.recommendation, 'manual-intervention');
  assert.equal(result.verdict.retryAllowed, false);
  assert.equal(result.verdict.retryBlocked, true);
  assert.equal(result.nextBackoffSeconds, null);
  assert.deepEqual(
    result.reusableChunks.map((chunk) => chunk.chunkId),
    ['c1'],
  );
  assert.equal(result.metrics.expectedRerenderFrames, 600);
  assert.equal(result.metrics.savingsRate, 0.3333);
  const codes = result.findings.map((finding) => finding.code);
  assert.ok(codes.includes('RETRY_LIMIT_EXCEEDED'));
  assert.ok(codes.includes('REPEATED_FAILURE'));
  assert.ok(codes.includes('LOW_COMPLETION'));
});

test('마크다운 리포트에 판정·구간·지표·발견사항이 포함된다', () => {
  const result = inspectExport(loadSample('retry-exceeded.json'));
  const markdown = renderMarkdownReport(result);
  assert.match(markdown, /# 몬타컷 내보내기 복구 계획 리포트: job-retry-exceeded-003/);
  assert.match(markdown, /## 판정/);
  assert.match(markdown, /## 재사용 구간/);
  assert.match(markdown, /## 재렌더 구간/);
  assert.match(markdown, /## 지표/);
  assert.match(markdown, /## 규칙 발견사항/);
  assert.match(markdown, /수동 개입 필요/);
  assert.match(markdown, /RETRY_LIMIT_EXCEEDED/);
});

test('발견사항이 없으면 리포트에 없다고 표시한다', () => {
  const result = inspectExport(loadSample('partial-recovery.json'));
  const markdown = renderMarkdownReport(result);
  assert.match(markdown, /발견된 규칙 위반이 없습니다\./);
});

test('JSON 결과는 직렬화 가능하고 핵심 필드를 유지한다', () => {
  const result = inspectExport(loadSample('partial-recovery.json'));
  const parsed = JSON.parse(JSON.stringify(result));
  assert.equal(parsed.schemaVersion, '1.0');
  assert.equal(parsed.verdict.recommendation, 'resume-partial');
  assert.equal(parsed.metrics.totalFrames, 1000);
  assert.ok(Array.isArray(parsed.findings));
});

test('구간 겹침이 있으면 계획이 무효이고 전체 프레임을 재렌더한다', () => {
  const result = inspectExport(
    makeInput({
      chunks: [
        makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 60, checksum: 'sha256:c1' }),
        makeChunk({ chunkId: 'c2', startFrame: 50, endFrame: 100, checksum: 'sha256:c2' }),
      ],
    }),
  );
  assert.equal(result.planValid, false);
  assert.equal(result.verdict.structuralInvalid, true);
  assert.equal(result.verdict.recommendation, 'full-rerender');
  assert.equal(result.reusableChunks.length, 0);
  assert.equal(result.rerenderChunks.length, 2);
  assert.equal(result.metrics.expectedRerenderFrames, 100);
  assert.equal(result.metrics.savingsRate, 0);
  assert.ok(result.rerenderChunks.every((chunk) => chunk.reasons.includes('STRUCTURAL_INVALID')));
});

test('빈틈이 있으면 계획이 무효이고 전체 프레임을 재렌더한다', () => {
  const result = inspectExport(
    makeInput({
      chunks: [
        makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 40, checksum: 'sha256:c1' }),
        makeChunk({ chunkId: 'c2', startFrame: 50, endFrame: 100, checksum: 'sha256:c2' }),
      ],
    }),
  );
  assert.equal(result.planValid, false);
  assert.equal(result.metrics.expectedRerenderFrames, 100);
  assert.equal(result.metrics.savedFrames, 0);
});

test('체크섬 누락으로 차단된 완료 구간은 사유와 함께 재렌더 목록에 들어간다', () => {
  const result = inspectExport(
    makeInput({
      chunks: [
        makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50, checksum: null }),
        makeChunk({ chunkId: 'c2', startFrame: 50, endFrame: 100, checksum: 'sha256:c2' }),
      ],
    }),
  );
  assert.deepEqual(
    result.reusableChunks.map((chunk) => chunk.chunkId),
    ['c2'],
  );
  assert.equal(result.rerenderChunks[0].chunkId, 'c1');
  assert.ok(result.rerenderChunks[0].reasons.includes('CHECKSUM_MISSING'));
  assert.equal(result.metrics.expectedRerenderFrames, 50);
});

test('재시도 횟수에 따라 다음 백오프가 지수 증가하고 상한에 걸린다', () => {
  const baseInput = {
    chunks: [
      makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50, checksum: 'sha256:c1' }),
      makeChunk({
        chunkId: 'c2',
        startFrame: 50,
        endFrame: 100,
        status: 'failed',
        checksum: null,
        attempts: 2,
        failureCode: 'ENCODER_CRASH',
      }),
    ],
  };
  const first = inspectExport(makeInput(baseInput, { maxRetries: 3 }));
  assert.equal(first.nextBackoffSeconds, 30);

  const capped = inspectExport(
    makeInput(baseInput, { maxRetries: 3, backoffBaseSeconds: 200, backoffMaxSeconds: 300 }),
  );
  assert.equal(capped.nextBackoffSeconds, 300);
});

test('모든 구간이 재사용 가능하면 재렌더가 없고 백오프는 0초다', () => {
  const result = inspectExport(makeInput());
  assert.equal(result.verdict.recommendation, 'resume-partial');
  assert.equal(result.rerenderChunks.length, 0);
  assert.equal(result.metrics.expectedRerenderFrames, 0);
  assert.equal(result.metrics.savingsRate, 1);
  assert.equal(result.nextBackoffSeconds, 0);
});

test('재시도 초과 실패 구간의 재렌더 사유에 규칙 코드와 미완료가 포함된다', () => {
  const result = inspectExport(
    makeInput(
      {
        chunks: [
          makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50, checksum: 'sha256:c1' }),
          makeChunk({
            chunkId: 'c2',
            startFrame: 50,
            endFrame: 100,
            status: 'failed',
            checksum: null,
            attempts: 3,
            failureCode: 'ENCODER_CRASH',
          }),
        ],
      },
      { maxRetries: 2 },
    ),
  );
  const rerender = result.rerenderChunks.find((chunk) => chunk.chunkId === 'c2');
  assert.ok(rerender);
  assert.ok(rerender.reasons.includes('RETRY_LIMIT_EXCEEDED'));
  assert.ok(rerender.reasons.includes('NOT_COMPLETED'));
});

test('잘못된 입력은 한국어 메시지의 검증 예외를 던진다', () => {
  assert.throws(
    () => inspectExport(makeInput({ jobId: '' })),
    (error) => {
      assert.ok(error instanceof ExportRecoveryValidationError);
      assert.match(error.message, /작업 ID는 비어 있지 않은 문자열이어야 합니다/);
      return true;
    },
  );
});

test('리포트에는 재사용·재렌더 구간 ID와 절감률이 표시된다', () => {
  const result = inspectExport(loadSample('partial-recovery.json'));
  const markdown = renderMarkdownReport(result);
  assert.match(markdown, /\| c1 \| 0 \| 250 \| 250 \|/);
  assert.match(markdown, /\| c3 \| 500 \| 750 \| 250 \| failed \| NOT_COMPLETED \|/);
  assert.match(markdown, /절감률 75\.0%/);
  assert.match(markdown, /다음 재시도 백오프: 15초/);
});
