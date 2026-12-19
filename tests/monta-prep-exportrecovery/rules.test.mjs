import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeJob, normalizePolicy } from '../../src/modules/monta-prep-exportrecovery/scripts/export/recovery-schema.mjs';
import { RULE_CODES, computeBackoffSeconds, evaluateRules } from '../../src/modules/monta-prep-exportrecovery/scripts/export/recovery-rules.mjs';
import { makeChunk, makeJob, makePolicy } from '../../src/modules/monta-prep-exportrecovery/helpers/fixtures.mjs';

function runRules(jobOverrides = {}, policyOverrides = {}) {
  const job = normalizeJob(makeJob(jobOverrides));
  const policy = normalizePolicy(makePolicy(policyOverrides));
  return evaluateRules(job, policy);
}

function codes(findings) {
  return findings.map((finding) => finding.code);
}

test('정상 작업에는 발견사항이 없다', () => {
  assert.deepEqual(runRules(), []);
});

test('타임라인 해시가 다른 완료 구간은 재사용 차단된다', () => {
  const findings = runRules({
    chunks: [
      makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50, timelineHash: 'tl-old' }),
      makeChunk({ chunkId: 'c2', startFrame: 50, endFrame: 100, checksum: 'sha256:c2' }),
    ],
  });
  const finding = findings.find((f) => f.code === RULE_CODES.HASH_TIMELINE_MISMATCH);
  assert.ok(finding);
  assert.equal(finding.severity, 'block');
  assert.deepEqual(finding.chunkIds, ['c1']);
  assert.match(finding.message, /타임라인 해시/);
});

test('타임라인 해시가 누락된 완료 구간은 재사용 차단된다', () => {
  const findings = runRules({
    chunks: [
      makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50, timelineHash: null }),
      makeChunk({ chunkId: 'c2', startFrame: 50, endFrame: 100, checksum: 'sha256:c2' }),
    ],
  });
  const finding = findings.find((f) => f.code === RULE_CODES.HASH_TIMELINE_MISMATCH);
  assert.ok(finding);
  assert.match(finding.message, /해시가 없어/);
});

test('프리셋 해시가 다른 완료 구간은 재사용 차단된다', () => {
  const findings = runRules({
    chunks: [
      makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50, presetHash: 'ps-old' }),
      makeChunk({ chunkId: 'c2', startFrame: 50, endFrame: 100, checksum: 'sha256:c2' }),
    ],
  });
  const finding = findings.find((f) => f.code === RULE_CODES.HASH_PRESET_MISMATCH);
  assert.ok(finding);
  assert.equal(finding.severity, 'block');
  assert.deepEqual(finding.chunkIds, ['c1']);
});

test('체크섬이 누락된 완료 구간은 재사용 차단된다', () => {
  const findings = runRules({
    chunks: [
      makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50, checksum: null }),
      makeChunk({ chunkId: 'c2', startFrame: 50, endFrame: 100, checksum: 'sha256:c2' }),
    ],
  });
  const finding = findings.find((f) => f.code === RULE_CODES.CHECKSUM_MISSING);
  assert.ok(finding);
  assert.equal(finding.severity, 'block');
  assert.deepEqual(finding.chunkIds, ['c1']);
});

test('체크섬이 기대값과 다른 완료 구간은 재사용 차단된다', () => {
  const findings = runRules({
    checksumManifest: { c1: 'sha256:expected', c2: 'sha256:c2' },
  });
  const finding = findings.find((f) => f.code === RULE_CODES.CHECKSUM_MISMATCH);
  assert.ok(finding);
  assert.equal(finding.severity, 'block');
  assert.deepEqual(finding.chunkIds, ['c1']);
  assert.match(finding.message, /일치하지 않아/);
});

test('체크섬 검증이 꺼져 있으면 누락·불일치를 차단하지 않는다', () => {
  const findings = runRules(
    {
      checksumManifest: { c1: 'sha256:expected', c2: 'sha256:c2' },
      chunks: [
        makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50, checksum: null }),
        makeChunk({ chunkId: 'c2', startFrame: 50, endFrame: 100, checksum: 'sha256:c2' }),
      ],
    },
    { reuse: { requireTimelineHashMatch: true, requirePresetHashMatch: true, requireChecksum: false } },
  );
  assert.ok(!codes(findings).includes(RULE_CODES.CHECKSUM_MISSING));
  assert.ok(!codes(findings).includes(RULE_CODES.CHECKSUM_MISMATCH));
});

test('타임라인 해시 검사가 꺼져 있으면 해시 불일치를 차단하지 않는다', () => {
  const findings = runRules(
    {
      chunks: [
        makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50, timelineHash: 'tl-old' }),
        makeChunk({ chunkId: 'c2', startFrame: 50, endFrame: 100, checksum: 'sha256:c2' }),
      ],
    },
    { reuse: { requireTimelineHashMatch: false, requirePresetHashMatch: true, requireChecksum: true } },
  );
  assert.ok(!codes(findings).includes(RULE_CODES.HASH_TIMELINE_MISMATCH));
});

test('겹치는 구간은 차단되고 두 구간 ID가 포함된다', () => {
  const findings = runRules({
    checksumManifest: { c1: 'sha256:c1', c2: 'sha256:c2' },
    chunks: [
      makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 60 }),
      makeChunk({ chunkId: 'c2', startFrame: 50, endFrame: 100, checksum: 'sha256:c2' }),
    ],
  });
  const finding = findings.find((f) => f.code === RULE_CODES.CHUNK_OVERLAP);
  assert.ok(finding);
  assert.equal(finding.severity, 'block');
  assert.deepEqual(finding.chunkIds, ['c1', 'c2']);
  assert.match(finding.message, /10프레임 겹칩니다/);
});

test('구간 사이 빈틈은 차단된다', () => {
  const findings = runRules({
    checksumManifest: { c1: 'sha256:c1', c2: 'sha256:c2' },
    chunks: [
      makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 40 }),
      makeChunk({ chunkId: 'c2', startFrame: 50, endFrame: 100, checksum: 'sha256:c2' }),
    ],
  });
  const finding = findings.find((f) => f.code === RULE_CODES.CHUNK_GAP);
  assert.ok(finding);
  assert.equal(finding.severity, 'block');
  assert.deepEqual(finding.chunkIds, ['c1', 'c2']);
  assert.match(finding.message, /10프레임 빈틈/);
});

test('시작 구간 앞의 빈틈은 차단된다', () => {
  const findings = runRules({
    chunks: [makeChunk({ chunkId: 'c1', startFrame: 10, endFrame: 100, checksum: 'sha256:c1' })],
    checksumManifest: { c1: 'sha256:c1' },
  });
  const finding = findings.find((f) => f.code === RULE_CODES.CHUNK_GAP);
  assert.ok(finding);
  assert.deepEqual(finding.chunkIds, ['c1']);
  assert.match(finding.message, /0~10 프레임/);
});

test('마지막 구간 뒤의 빈틈은 차단된다', () => {
  const findings = runRules({
    chunks: [makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 80, checksum: 'sha256:c1' })],
    checksumManifest: { c1: 'sha256:c1' },
  });
  const finding = findings.find((f) => f.code === RULE_CODES.CHUNK_GAP);
  assert.ok(finding);
  assert.deepEqual(finding.chunkIds, ['c1']);
  assert.match(finding.message, /80~100 프레임/);
});

test('전체 프레임 수를 넘는 구간은 범위 초과로 차단된다', () => {
  const findings = runRules({
    chunks: [makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 120, checksum: 'sha256:c1' })],
    checksumManifest: { c1: 'sha256:c1' },
  });
  const finding = findings.find((f) => f.code === RULE_CODES.CHUNK_OUT_OF_RANGE);
  assert.ok(finding);
  assert.equal(finding.severity, 'block');
  assert.deepEqual(finding.chunkIds, ['c1']);
});

test('최대 재시도에 도달한 실패 구간은 재시도가 차단된다', () => {
  const findings = runRules({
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
  });
  const finding = findings.find((f) => f.code === RULE_CODES.RETRY_LIMIT_EXCEEDED);
  assert.ok(finding);
  assert.equal(finding.severity, 'block');
  assert.deepEqual(finding.chunkIds, ['c2']);
  assert.match(finding.message, /수동 개입/);
});

test('최대 재시도 미만이면 재시도 차단이 발생하지 않는다', () => {
  const findings = runRules({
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
  });
  assert.ok(!codes(findings).includes(RULE_CODES.RETRY_LIMIT_EXCEEDED));
});

test('최대 재시도가 0이면 첫 실패(시도 1회)에서 재시도가 차단된다', () => {
  const findings = runRules(
    {
      chunks: [
        makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50, checksum: 'sha256:c1' }),
        makeChunk({
          chunkId: 'c2',
          startFrame: 50,
          endFrame: 100,
          status: 'failed',
          checksum: null,
          attempts: 1,
          failureCode: 'ENCODER_CRASH',
        }),
      ],
    },
    { maxRetries: 0 },
  );
  const finding = findings.find((f) => f.code === RULE_CODES.RETRY_LIMIT_EXCEEDED);
  assert.ok(finding);
  assert.deepEqual(finding.chunkIds, ['c2']);
});

test('같은 실패 사유가 반복되면 경고와 백오프 제안을 낸다', () => {
  const findings = runRules({
    chunks: [
      makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50, checksum: 'sha256:c1' }),
      makeChunk({
        chunkId: 'c2',
        startFrame: 50,
        endFrame: 75,
        status: 'failed',
        checksum: null,
        attempts: 1,
        failureCode: 'ENCODER_CRASH',
      }),
      makeChunk({
        chunkId: 'c3',
        startFrame: 75,
        endFrame: 100,
        status: 'failed',
        checksum: null,
        attempts: 1,
        failureCode: 'ENCODER_CRASH',
      }),
    ],
  });
  const finding = findings.find((f) => f.code === RULE_CODES.REPEATED_FAILURE);
  assert.ok(finding);
  assert.equal(finding.severity, 'warn');
  assert.deepEqual(finding.chunkIds, ['c2', 'c3']);
  assert.equal(finding.failureCode, 'ENCODER_CRASH');
  assert.equal(finding.suggestedBackoffSeconds, 30);
  assert.match(finding.message, /백오프 30초/);
});

test('반복 실패가 기준 횟수 미만이면 경고하지 않는다', () => {
  const findings = runRules({
    chunks: [
      makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50, checksum: 'sha256:c1' }),
      makeChunk({
        chunkId: 'c2',
        startFrame: 50,
        endFrame: 100,
        status: 'failed',
        checksum: null,
        attempts: 1,
        failureCode: 'ENCODER_CRASH',
      }),
    ],
  });
  assert.ok(!codes(findings).includes(RULE_CODES.REPEATED_FAILURE));
});

test('완료 구간 비율이 기준값과 같으면 전체 재렌더 경고가 없다', () => {
  const findings = runRules({
    chunks: [
      makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 50, checksum: 'sha256:c1' }),
      makeChunk({
        chunkId: 'c2',
        startFrame: 50,
        endFrame: 100,
        status: 'failed',
        checksum: null,
        attempts: 1,
        failureCode: 'ENCODER_CRASH',
      }),
    ],
  });
  assert.ok(!codes(findings).includes(RULE_CODES.LOW_COMPLETION));
});

test('완료 구간 비율이 기준값보다 낮으면 전체 재렌더 경고가 난다', () => {
  const findings = runRules({
    chunks: [
      makeChunk({ chunkId: 'c1', startFrame: 0, endFrame: 34, checksum: 'sha256:c1' }),
      makeChunk({
        chunkId: 'c2',
        startFrame: 34,
        endFrame: 67,
        status: 'failed',
        checksum: null,
        attempts: 1,
        failureCode: 'RENDER_TIMEOUT',
      }),
      makeChunk({
        chunkId: 'c3',
        startFrame: 67,
        endFrame: 100,
        status: 'failed',
        checksum: null,
        attempts: 1,
        failureCode: 'RENDER_TIMEOUT',
      }),
    ],
  });
  const finding = findings.find((f) => f.code === RULE_CODES.LOW_COMPLETION);
  assert.ok(finding);
  assert.equal(finding.severity, 'warn');
  assert.match(finding.message, /33\.3%/);
  assert.match(finding.message, /전체 재렌더/);
});

test('백오프 계산은 지수 증가와 상한을 지킨다', () => {
  assert.equal(computeBackoffSeconds(15, 300, 0), 15);
  assert.equal(computeBackoffSeconds(15, 300, 1), 30);
  assert.equal(computeBackoffSeconds(15, 300, 2), 60);
  assert.equal(computeBackoffSeconds(15, 300, 10), 300);
});
