import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.join(projectRoot, 'cli.mjs');

function runCli(args) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd: projectRoot,
    encoding: 'utf8',
  });
}

test('CLI --list는 모든 샘플 ID를 출력한다', () => {
  const res = runCli(['--list']);
  assert.equal(res.status, 0);
  for (const id of ['normal', 'cycle', 'master-unreachable', 'channel-mismatch', 'solo-priority', 'mute-prefader', 'clipping-risk', 'empty-routing']) {
    assert.ok(res.stdout.includes(id));
  }
});

test('CLI --all --format json은 8건 이상의 결과 배열을 출력한다', () => {
  const res = runCli(['--all', '--format', 'json']);
  assert.equal(res.status, 0);
  const results = JSON.parse(res.stdout);
  assert.ok(Array.isArray(results));
  assert.ok(results.length >= 8);
  assert.equal(results.find((r) => r.id === 'normal').status, 'pass');
  assert.equal(results.find((r) => r.id === 'clipping-risk').status, 'warning');
});

test('CLI --all 기본 출력은 마크다운 요약이다', () => {
  const res = runCli(['--all']);
  assert.equal(res.status, 0);
  assert.ok(res.stdout.includes('# 멀티트랙 버스·라우팅 정합 검사 요약'));
  assert.ok(res.stdout.includes('| 샘플 | 이름 | 판정 |'));
});

test('CLI --sample normal --format json은 단일 결과를 출력한다', () => {
  const res = runCli(['--sample', 'normal', '--format', 'json']);
  assert.equal(res.status, 0);
  const result = JSON.parse(res.stdout);
  assert.equal(result.id, 'normal');
  assert.equal(result.status, 'pass');
});

test('CLI --sample cycle은 마크다운으로 순환 오류를 출력한다', () => {
  const res = runCli(['--sample', 'cycle']);
  assert.equal(res.status, 0);
  assert.ok(res.stdout.includes('CYCLE_ROUTING'));
  assert.ok(res.stdout.includes('순환 경로'));
});

test('CLI --input 파일을 읽어 검사한다', () => {
  const fixture = path.join(projectRoot, 'fixtures', 'custom-input.json');
  const res = runCli(['--input', fixture, '--format', 'json']);
  assert.equal(res.status, 0);
  const result = JSON.parse(res.stdout);
  assert.equal(result.id, 'fixture-custom');
  assert.equal(result.status, 'pass');
});

test('CLI 알 수 없는 샘플 ID는 종료 코드 2', () => {
  const res = runCli(['--sample', 'nope']);
  assert.equal(res.status, 2);
  assert.ok(res.stderr.includes('알 수 없는 샘플 ID'));
});

test('CLI 지원하지 않는 format은 종료 코드 2', () => {
  const res = runCli(['--all', '--format', 'xml']);
  assert.equal(res.status, 2);
  assert.ok(res.stderr.includes('지원하지 않는 format'));
});

test('CLI --help는 사용법을 출력하고 종료 코드 0', () => {
  const res = runCli(['--help']);
  assert.equal(res.status, 0);
  assert.ok(res.stdout.includes('사용법:'));
});
