import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url));
import { SchemaError } from './index.mjs';
import { runCli } from './cli.mjs';

const CLI_PATH = join(HERE, 'cli.mjs');
const NORMAL_SAMPLE = join(HERE, 'samples', 'normal.json');
const ERROR_SAMPLE = join(HERE, 'samples', 'excess.json');
const WARNING_SAMPLE = join(HERE, 'samples', 'warning-boundary.json');

function makeTempDir() {
  return mkdtempSync(join(HERE, '.tmp-cli-'));
}

test('runCli: 기본 형식은 마크다운이며 통과 시 종료 코드 0', () => {
  const { report, output, exitCode } = runCli([NORMAL_SAMPLE]);
  assert.equal(exitCode, 0);
  assert.equal(report.status, 'pass');
  assert.ok(output.includes('# 대본-클립 정렬·커버리지 검사 결과'));
});

test('runCli: --format json 으로 보고서 JSON 을 반환한다', () => {
  const { report, output, exitCode } = runCli([NORMAL_SAMPLE, '--format', 'json']);
  assert.equal(exitCode, 0);
  const parsed = JSON.parse(output);
  assert.equal(parsed.meta.inputId, 'sample-normal');
  assert.deepEqual(parsed, report);
});

test('runCli: 경고 판정은 종료 코드 0', () => {
  const { report, exitCode } = runCli([WARNING_SAMPLE, '--format', 'json']);
  assert.equal(report.status, 'warning');
  assert.equal(exitCode, 0);
});

test('runCli: 오류 판정은 종료 코드 1', () => {
  const { report, exitCode } = runCli([ERROR_SAMPLE, '--format', 'json']);
  assert.equal(report.status, 'error');
  assert.equal(exitCode, 1);
});

test('runCli: --out 으로 파일에 저장한다', () => {
  const dir = makeTempDir();
  try {
    const outPath = join(dir, 'report.md');
    const { output, exitCode } = runCli([NORMAL_SAMPLE, '--out', outPath]);
    assert.equal(exitCode, 0);
    const saved = readFileSync(outPath, 'utf8');
    assert.equal(saved, output);
    assert.ok(saved.includes('## 문장별 배정'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runCli: 없는 파일·잘못된 JSON·잘못된 옵션은 SchemaError', () => {
  const dir = makeTempDir();
  try {
    const badJson = join(dir, 'bad.json');
    writeFileSync(badJson, '{ not json', 'utf8');
    assert.throws(() => runCli([join(dir, 'missing.json')]), SchemaError);
    assert.throws(() => runCli([badJson]), SchemaError);
    assert.throws(() => runCli([NORMAL_SAMPLE, '--format', 'xml']), SchemaError);
    assert.throws(() => runCli([NORMAL_SAMPLE, '--unknown']), SchemaError);
    assert.throws(() => runCli([]), SchemaError);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runCli: --help 는 사용법을 출력하고 종료 코드 0', () => {
  const { output, exitCode } = runCli(['--help']);
  assert.equal(exitCode, 0);
  assert.ok(output.includes('사용법: node cli.mjs'));
});

test('cli 실행: 종료 코드 0/1/2 가 프로세스에 반영된다', () => {
  const pass = spawnSync(process.execPath, [CLI_PATH, NORMAL_SAMPLE], {
    encoding: 'utf8',
  });
  assert.equal(pass.status, 0);
  assert.ok(pass.stdout.includes('## 요약'));

  const error = spawnSync(process.execPath, [CLI_PATH, ERROR_SAMPLE, '--format', 'json'], {
    encoding: 'utf8',
  });
  assert.equal(error.status, 1);
  assert.equal(JSON.parse(error.stdout).status, 'error');

  const usage = spawnSync(process.execPath, [CLI_PATH, '--format', 'json'], {
    encoding: 'utf8',
  });
  assert.equal(usage.status, 2);
  assert.ok(usage.stderr.includes('입력 오류'));
});
