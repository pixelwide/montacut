import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SchemaError } from '../../src/modules/monta-prep-speaker/scripts/speaker/index.mjs';
import { runCli } from '../../src/modules/monta-prep-speaker/scripts/speaker/cli.mjs';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const CLI_PATH = join(TEST_DIR, '..', '..', 'src/modules/monta-prep-speaker', 'scripts', 'speaker', 'cli.mjs');
const NORMAL_SAMPLE = join(TEST_DIR, '..', '..', 'src/modules/monta-prep-speaker', 'samples', 'normal.json');
const ERROR_SAMPLE = join(TEST_DIR, '..', '..', 'src/modules/monta-prep-speaker', 'samples', 'empty-text.json');

function makeTempDir() {
  return mkdtempSync(join(TEST_DIR, '.tmp-cli-'));
}

test('runCli: --format json 으로 보고서 JSON 을 반환한다', () => {
  const { report, output, exitCode } = runCli([
    NORMAL_SAMPLE,
    '--format',
    'json',
  ]);
  assert.equal(exitCode, 0);
  assert.equal(report.summary.status, 'pass');
  const parsed = JSON.parse(output);
  assert.equal(parsed.meta.inputId, 'sample-normal');
});

test('runCli: 기본 형식은 마크다운이며 통과 시 종료 코드 0', () => {
  const { output, exitCode } = runCli([NORMAL_SAMPLE]);
  assert.equal(exitCode, 0);
  assert.match(output, /^# 정상 자동자막 세그먼트/);
  assert.match(output, /전체 판정: \*\*통과\*\*/);
});

test('runCli: 오류 판정 샘플은 종료 코드 1 을 반환한다', () => {
  const { report, exitCode } = runCli([ERROR_SAMPLE, '--format', 'json']);
  assert.equal(report.summary.status, 'error');
  assert.equal(exitCode, 1);
});

test('runCli: --out 으로 결과 파일을 저장한다', () => {
  const dir = makeTempDir();
  try {
    const outPath = join(dir, 'report.md');
    const { output } = runCli([NORMAL_SAMPLE, '--out', outPath]);
    assert.equal(output.includes('## 세그먼트별 판정'), true);
    const saved = readFileSync(outPath, 'utf8');
    assert.equal(saved, output);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runCli: 입력 파일이 없으면 SchemaError 를 던진다', () => {
  assert.throws(
    () => runCli([join(TEST_DIR, '..', '..', 'src/modules/monta-prep-speaker', 'samples', 'missing.json')]),
    SchemaError,
  );
});

test('runCli: 경고 판정 샘플은 종료 코드 0 을 반환한다', () => {
  const warningSample = join(TEST_DIR, '..', '..', 'src/modules/monta-prep-speaker', 'samples', 'cut-boundary-crossing.json');
  const { report, exitCode } = runCli([warningSample, '--format', 'json']);
  assert.equal(report.summary.status, 'warning');
  assert.equal(exitCode, 0);
});

test('runCli: JSON 파싱 실패와 알 수 없는 옵션은 SchemaError', () => {
  const dir = makeTempDir();
  try {
    const badPath = join(dir, 'bad.json');
    writeFileSync(badPath, '{ not json', 'utf8');
    assert.throws(() => runCli([badPath]), SchemaError);
    assert.throws(() => runCli([NORMAL_SAMPLE, '--format', 'xml']), SchemaError);
    assert.throws(() => runCli([NORMAL_SAMPLE, '--unknown']), SchemaError);
    assert.throws(() => runCli([]), SchemaError);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runCli: 옵션 누락과 불필요한 인자는 SchemaError', () => {
  assert.throws(() => runCli([NORMAL_SAMPLE, '--format']), SchemaError);
  assert.throws(() => runCli([NORMAL_SAMPLE, '--out']), SchemaError);
  assert.throws(
    () => runCli([NORMAL_SAMPLE, ERROR_SAMPLE]),
    SchemaError,
  );
});

test('CLI 실행 파일: 정상 샘플 JSON 출력과 종료 코드 0', () => {
  const result = spawnSync(
    process.execPath,
    [CLI_PATH, NORMAL_SAMPLE, '--format', 'json'],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.summary.status, 'pass');
});

test('CLI 실행 파일: 오류 샘플은 종료 코드 1, 입력 오류는 종료 코드 2', () => {
  const errorResult = spawnSync(process.execPath, [CLI_PATH, ERROR_SAMPLE], {
    encoding: 'utf8',
  });
  assert.equal(errorResult.status, 1);
  assert.match(errorResult.stdout, /전체 판정: \*\*오류\*\*/);

  const usageResult = spawnSync(process.execPath, [CLI_PATH], {
    encoding: 'utf8',
  });
  assert.equal(usageResult.status, 2);
  assert.match(usageResult.stderr, /입력 오류/);
});
