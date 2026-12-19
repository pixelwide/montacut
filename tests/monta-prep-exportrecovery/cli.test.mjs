import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cliPath = fileURLToPath(new URL('../../src/modules/monta-prep-exportrecovery/scripts/export/recovery-cli.mjs', import.meta.url));
const samplePath = fileURLToPath(new URL('../../src/modules/monta-prep-exportrecovery/samples/partial-recovery.json', import.meta.url));
const packagePath = fileURLToPath(new URL('../../src/modules/monta-prep-exportrecovery/package.json', import.meta.url));

function runCli(args) {
  return spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });
}

test('CLI는 샘플을 마크다운 리포트로 출력한다', () => {
  const result = runCli([samplePath]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /# 몬타컷 내보내기 복구 계획 리포트: job-partial-001/);
  assert.match(result.stdout, /부분 재개/);
});

test('CLI는 --format=json으로 JSON 결과를 출력한다', () => {
  const result = runCli([samplePath, '--format=json']);
  assert.equal(result.status, 0);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.verdict.recommendation, 'resume-partial');
  assert.equal(parsed.metrics.savingsRate, 0.75);
});

test('CLI는 인자가 없으면 종료 코드 2를 반환한다', () => {
  const result = runCli([]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /사용법/);
});

test('CLI는 지원하지 않는 형식이면 입력 검증보다 먼저 종료 코드 2를 반환한다', () => {
  const result = runCli([packagePath, '--format=xml']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /지원하지 않는 형식/);
});

test('CLI는 없는 파일에 종료 코드 2를 반환한다', () => {
  const result = runCli(['/nonexistent-montacut-recovery-input.json']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /읽을 수 없습니다/);
});

test('CLI는 스키마에 맞지 않는 JSON 입력에 종료 코드 1을 반환한다', () => {
  const result = runCli([packagePath]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /입력이 올바르지 않습니다/);
});
