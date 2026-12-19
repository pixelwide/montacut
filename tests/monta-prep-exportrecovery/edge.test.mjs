import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ExportRecoveryValidationError,
  inspectExport,
  normalizeJob,
  normalizePolicy,
  renderMarkdownReport,
  validateJob,
  validatePolicy,
  RULE_CODES,
  computeBackoffSeconds,
  evaluateRules,
} from '../../src/modules/monta-prep-exportrecovery/scripts/export/recovery-index.mjs';
import { makeChunk, makeJob, makePolicy, makeInput } from '../../src/modules/monta-prep-exportrecovery/helpers/fixtures.mjs';

test('희소 chunks 배열은 빈 슬롯을 검증 오류로 처리한다', () => {
  const sparse = new Array(1);
  const result = validateJob(makeJob({ chunks: sparse }));
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path === 'job.chunks[0]'));
  assert.throws(
    () => inspectExport({ job: makeJob({ chunks: sparse }) }),
    (error) => error instanceof ExportRecoveryValidationError,
  );
});

test('구간 항목이 null이거나 문자열이면 각각 오류를 반환한다', () => {
  const result = validateJob(
    makeJob({ chunks: [null, 'bad', makeChunk({ chunkId: 'c2', startFrame: 50, endFrame: 100 })] }),
  );
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path === 'job.chunks[0]'));
  assert.ok(result.errors.some((e) => e.path === 'job.chunks[1]'));
});

test('체크섬 목록의 빈 키와 빈 failureCode를 오류로 처리한다', () => {
  const manifestResult = validateJob(makeJob({ checksumManifest: { '': 'sha256:x' } }));
  assert.equal(manifestResult.valid, false);
  assert.ok(manifestResult.errors.some((e) => e.path === 'job.checksumManifest.'));
  const codeResult = validateJob(makeJob({ failureCode: '  ' }));
  assert.equal(codeResult.valid, false);
  assert.ok(codeResult.errors.some((e) => e.path === 'job.failureCode'));
});

test('정책 백오프 누락 필드는 기본값과 비교해 검증한다', () => {
  const tooHighBase = validatePolicy({ backoffBaseSeconds: 301 });
  assert.equal(tooHighBase.valid, false);
  assert.ok(tooHighBase.errors.some((e) => e.path === 'policy.backoffMaxSeconds'));

  const tooLowMax = validatePolicy({ backoffMaxSeconds: 14 });
  assert.equal(tooLowMax.valid, false);
  assert.ok(tooLowMax.errors.some((e) => e.path === 'policy.backoffMaxSeconds'));

  assert.equal(validatePolicy({ backoffBaseSeconds: 300 }).valid, true);
  assert.equal(validatePolicy({ backoffBaseSeconds: 15, backoffMaxSeconds: 15 }).valid, true);
});

test('완료율 기준값 0과 1 경계는 유효하고 범위 밖은 오류다', () => {
  assert.equal(validatePolicy({ lowCompletionThreshold: 0 }).valid, true);
  assert.equal(validatePolicy({ lowCompletionThreshold: 1 }).valid, true);
  assert.equal(validatePolicy({ lowCompletionThreshold: -0.1 }).valid, false);
  assert.equal(validatePolicy({ lowCompletionThreshold: 1.1 }).valid, false);
});

test('정책 reuse가 null이면 검증 오류를 반환한다', () => {
  const result = validatePolicy({ reuse: null });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.path === 'policy.reuse'));
});

test('normalizePolicy는 null·비객체 입력에도 기본값을 반환한다', () => {
  for (const input of [null, undefined, 'bad', []]) {
    const normalized = normalizePolicy(input);
    assert.equal(normalized.maxRetries, 2);
    assert.equal(normalized.reuse.requireChecksum, true);
    assert.equal(normalized.backoffBaseSeconds, 15);
    assert.equal(normalized.backoffMaxSeconds, 300);
  }
  assert.equal(normalizePolicy({ reuse: null }).reuse.requireTimelineHashMatch, true);
});

test('normalizeJob은 체크섬 누락을 null로 정규화한다', () => {
  const job = normalizeJob(
    makeJob({
      chunks: [makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 100, checksum: undefined })],
    }),
  );
  assert.equal(job.chunks[0].checksum, null);
  assert.equal(job.failureCode, null);
});

test('백오프 계산은 음수 지수와 0 기본값, 큰 지수를 안전하게 처리한다', () => {
  assert.equal(computeBackoffSeconds(15, 300, -1), 15);
  assert.equal(computeBackoffSeconds(0, 300, 5), 0);
  assert.equal(computeBackoffSeconds(15, 300, 1000), 300);
});

test('pending 구간은 재사용되지 않고 미완료 사유가 붙는다', () => {
  const result = inspectExport(
    makeInput({
      chunks: [
        makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50, checksum: 'sha256:c1' }),
        makeChunk({
          chunkId: 'c2',
          startFrame: 50,
          endFrame: 100,
          status: 'pending',
          checksum: null,
          attempts: 0,
        }),
      ],
    }),
  );
  assert.equal(result.verdict.recommendation, 'resume-partial');
  assert.deepEqual(result.reusableChunks.map((c) => c.chunkId), ['c1']);
  const rerender = result.rerenderChunks.find((c) => c.chunkId === 'c2');
  assert.ok(rerender.reasons.includes('NOT_COMPLETED'));
  assert.equal(result.nextBackoffSeconds, 15);
  assert.equal(result.metrics.failedChunks, 0);
});

test('체크섬 목록에 없는 완료 구간은 체크섬 불일치로 보지 않는다', () => {
  const job = normalizeJob(
    makeJob({
      checksumManifest: {},
      chunks: [
        makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50, checksum: 'sha256:c1' }),
        makeChunk({ chunkId: 'c2', startFrame: 50, endFrame: 100, checksum: 'sha256:c2' }),
      ],
    }),
  );
  const findings = evaluateRules(job, normalizePolicy(makePolicy()));
  assert.ok(!findings.some((f) => f.code === RULE_CODES.CHECKSUM_MISMATCH));
});

test('범위 초과 구간은 구조 무효로 전체 프레임을 재렌더한다', () => {
  const result = inspectExport(
    makeInput({
      totalFrames: 100,
      chunks: [makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 120, checksum: 'sha256:c1' })],
    }),
  );
  assert.equal(result.planValid, false);
  assert.equal(result.verdict.structuralInvalid, true);
  assert.equal(result.metrics.expectedRerenderFrames, 100);
  assert.equal(result.metrics.savedFrames, 0);
  assert.ok(result.findings.some((f) => f.code === RULE_CODES.CHUNK_OUT_OF_RANGE));
});

test('재시도 차단과 구조 무효가 함께 있으면 수동 개입이 우선한다', () => {
  const result = inspectExport(
    makeInput(
      {
        chunks: [
          makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 60, checksum: 'sha256:c1' }),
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
  assert.equal(result.verdict.recommendation, 'manual-intervention');
  assert.equal(result.verdict.retryBlocked, true);
  assert.equal(result.verdict.structuralInvalid, true);
  assert.equal(result.metrics.expectedRerenderFrames, 100);
  assert.equal(result.reusableChunks.length, 0);
});

test('여러 재사용 차단 사유가 겹쳐도 재렌더 사유는 중복 없이 유지된다', () => {
  const result = inspectExport(
    makeInput({
      checksumManifest: { c1: 'sha256:expected', c2: 'sha256:c2' },
      chunks: [
        makeChunk({
          chunkId: 'c1',
          startFrame: 0,
          endFrame: 50,
          timelineHash: 'tl-old',
          presetHash: 'ps-old',
          checksum: null,
        }),
        makeChunk({ chunkId: 'c2', startFrame: 50, endFrame: 100, checksum: 'sha256:c2' }),
      ],
    }),
  );
  const reasons = result.rerenderChunks.find((c) => c.chunkId === 'c1').reasons;
  assert.deepEqual(new Set(reasons), new Set([
    RULE_CODES.HASH_TIMELINE_MISMATCH,
    RULE_CODES.HASH_PRESET_MISMATCH,
    RULE_CODES.CHECKSUM_MISSING,
  ]));
  assert.equal(reasons.length, new Set(reasons).size);
});

test('완료율 기준값 0이면 미완료가 있어도 경고하지 않는다', () => {
  const job = normalizeJob(
    makeJob({
      chunks: [
        makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50, status: 'failed', checksum: null }),
        makeChunk({ chunkId: 'c2', startFrame: 50, endFrame: 100, status: 'failed', checksum: null }),
      ],
    }),
  );
  const findings = evaluateRules(job, normalizePolicy(makePolicy({ lowCompletionThreshold: 0 })));
  assert.ok(!findings.some((f) => f.code === RULE_CODES.LOW_COMPLETION));
});

test('구조 무효 리포트에도 판정과 재렌더 사유가 표시된다', () => {
  const result = inspectExport(
    makeInput({
      chunks: [
        makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 60, checksum: 'sha256:c1' }),
        makeChunk({ chunkId: 'c2', startFrame: 50, endFrame: 100, checksum: 'sha256:c2' }),
      ],
    }),
  );
  const markdown = renderMarkdownReport(result);
  assert.match(markdown, /계획 유효: 아니오/);
  assert.match(markdown, /CHUNK_OVERLAP/);
  assert.match(markdown, /STRUCTURAL_INVALID/);
});
