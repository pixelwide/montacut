import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const cli = join(root, 'cli.mjs');
const sample = join(root, 'samples', 'j-cut-normal.json');
const warningSample = join(root, 'samples', 'offset-exceeded.json');

function runCli(args, options = {}) {
  return execFileSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    ...options,
  });
}

test('CLI 기본 출력은 마크다운 요약이다', () => {
  const out = runCli([sample]);
  assert.match(out, /몬타컷 J컷·L컷 오디오 오프셋 정합 검사 결과/);
  assert.match(out, /전체 상태: \*\*통과\*\*/);
});

test('CLI --format json은 마크다운 없는 JSON을 출력한다', () => {
  const out = runCli([sample, '--format', 'json']);
  const parsed = JSON.parse(out);
  assert.equal(parsed.status, 'pass');
  assert.equal(parsed.clips.length, 2);
  assert.equal(parsed.markdown, undefined);
});

test('CLI --json 별칭이 동작한다', () => {
  const out = runCli([warningSample, '--json']);
  const parsed = JSON.parse(out);
  assert.equal(parsed.status, 'warning');
  assert.equal(parsed.summary.offsetExceededCount, 1);
});

test('CLI --strict는 경고 결과에서 종료 코드 1을 반환한다', () => {
  assert.throws(
    () => runCli([warningSample, '--strict']),
    (error) => error.status === 1,
  );
});

test('CLI --strict는 통과 결과에서 종료 코드 0을 반환한다', () => {
  const out = runCli([sample, '--strict']);
  assert.match(out, /전체 상태: \*\*통과\*\*/);
});

test('CLI는 없는 파일에 대해 오류 메시지와 종료 코드 1을 반환한다', () => {
  assert.throws(
    () => runCli([join(root, 'samples', 'does-not-exist.json')], { stdio: 'pipe' }),
    (error) => error.status === 1 && String(error.stderr).includes('입력 파일'),
  );
});

test('CLI --help는 사용법을 출력한다', () => {
  const out = runCli(['--help']);
  assert.match(out, /사용법:/);
  assert.match(out, /--format json\|markdown/);
});
