import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..', 'src/modules/monta-prep-timecode');
const cli = join(root, 'scripts', 'edl', 'cli.mjs');
const sample = join(root, 'samples', '01-same-fps-25.json');

function run(args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: root,
    encoding: 'utf8',
  });
}

test('CLI: --help는 사용법을 출력하고 종료 코드 0', () => {
  const res = run(['--help']);
  assert.equal(res.status, 0);
  assert.ok(res.stdout.includes('사용법: node scripts/edl/cli.mjs'));
});

test('CLI: 샘플 JSON을 마크다운/JSON으로 출력한다', () => {
  const md = run([sample]);
  assert.equal(md.status, 0);
  assert.ok(md.stdout.includes('# 몬타컷 타임코드 정합 검사 요약'));
  assert.ok(md.stdout.includes('## 클립 비교표'));

  const json = run([sample, '--json']);
  assert.equal(json.status, 0);
  const report = JSON.parse(json.stdout);
  assert.equal(report.summary.overallStatus, 'pass');
  assert.equal(report.summary.totalClips, 2);
});

test('CLI: 입력 누락·옵션 값 누락·알 수 없는 인자는 종료 코드 1과 오류 메시지', () => {
  const noInput = run([]);
  assert.equal(noInput.status, 1);
  assert.ok(noInput.stderr.includes('입력 JSON 파일 경로가 필요합니다.'));

  const missingFormat = run([sample, '--format']);
  assert.equal(missingFormat.status, 1);
  assert.ok(missingFormat.stderr.includes('--format 옵션 값이 필요합니다.'));

  const missingOut = run([sample, '--out']);
  assert.equal(missingOut.status, 1);
  assert.ok(missingOut.stderr.includes('--out 옵션 값이 필요합니다.'));

  const unknown = run([sample, '--nope']);
  assert.equal(unknown.status, 1);
  assert.ok(unknown.stderr.includes('알 수 없는 인자입니다'));
});
