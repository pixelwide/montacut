import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const cliPath = join(here, '..', '..', 'src/modules/monta-prep-proxysync', 'scripts', 'proxy-sync', 'cli.mjs');

test('CLI: --json은 합성 샘플 12건 분석 JSON을 출력한다', () => {
  const run = spawnSync(process.execPath, [cliPath, '--json'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const batch = JSON.parse(run.stdout);
  assert.equal(batch.summary.totalCases, 12);
  assert.equal(batch.overallStatus, '오류');
  assert.equal(batch.results.length, 12);
});

test('CLI: 기본 실행은 마크다운 요약을 출력한다', () => {
  const run = spawnSync(process.execPath, [cliPath], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /# 몬타컷 프록시 오디오 정합 검사 요약/);
  assert.match(run.stdout, /case-01-normal/);
});

test('CLI: 입력 JSON 파일 1건을 분석한다', () => {
  const input = {
    id: 'cli-single',
    label: 'CLI 단건',
    original: {
      durationMs: 10000,
      frameRate: 30,
      audioSampleRate: 48000,
      channelCount: 2,
      channelLayout: ['L', 'R'],
      startTimecode: '00:00:00:00',
    },
    proxy: {
      durationMs: 10000,
      frameRate: 30,
      audioSampleRate: 48000,
      channelCount: 2,
      channelLayout: ['L', 'R'],
      startTimecode: '00:00:00:00',
    },
  };
  const run = spawnSync(process.execPath, [cliPath, '/dev/stdin', '--json'], {
    encoding: 'utf8',
    input: JSON.stringify(input),
  });
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.id, 'cli-single');
  assert.equal(result.status, '통과');
});

test('CLI: 알 수 없는 옵션은 종료 코드 2와 오류 메시지를 반환한다', () => {
  const run = spawnSync(process.execPath, [cliPath, '--bogus'], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /알 수 없는 옵션/);
});

test('CLI: 없는 입력 파일은 종료 코드 2를 반환한다', () => {
  const run = spawnSync(process.execPath, [cliPath, join(here, 'no-such-input.json')], {
    encoding: 'utf8',
  });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /입력 파일을 읽거나 파싱하지 못했습니다/);
});
