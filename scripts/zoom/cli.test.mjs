import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const cliPath = join(here, 'cli.mjs');
const sample = (name) => join(here, 'samples', name);

function runCli(args, options = {}) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    encoding: 'utf8',
    ...options,
  });
}

test('CLI는 입력 파일을 JSON 결과로 출력하고 통과 시 종료 코드 0이다', () => {
  const run = runCli([sample('01-basic-range.json')]);
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.summary.status, 'pass');
  assert.equal(result.viewport.effectiveZoom, 60);
  assert.equal(result.clips.selected.length, 2);
});

test('CLI는 --format markdown으로 마크다운 요약을 출력한다', () => {
  const run = runCli([sample('07-collapsed-clip.json'), '--format', 'markdown']);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^# 몬타컷 타임라인 가상화 범위 검사 결과/);
  assert.match(run.stdout, /판정: \*\*경고\*\*/);
  assert.match(run.stdout, /CLIPS_COLLAPSED/);
});

test('CLI는 --format=md 별칭을 지원한다', () => {
  const run = runCli([sample('04-playhead-anchor-zoom.json'), '--format=md']);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /## 플레이헤드 앵커 줌/);
  assert.match(run.stdout, /ANCHOR_ZOOM_OK/);
});

test('CLI는 표준 입력(-)에서 JSON을 읽는다', () => {
  const input = readFileSync(sample('03-overscan-boundary.json'), 'utf8');
  const run = runCli(['-'], { input });
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.summary.status, 'pass');
  assert.deepEqual(
    result.clips.selected.map((clip) => clip.id),
    ['o1', 'o3', 'o5'],
  );
});

test('CLI는 --out으로 결과를 파일에 저장한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cb-montazoom-'));
  const outPath = join(dir, 'result.json');
  try {
    const run = runCli([sample('05-scroll-end-clamp.json'), '--out', outPath]);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, '');
    const result = JSON.parse(readFileSync(outPath, 'utf8'));
    assert.equal(result.summary.status, 'warning');
    assert.equal(result.viewport.scrollClamp, 'end');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI는 오류 판정 입력에서 종료 코드 2를 반환한다', () => {
  const run = runCli([sample('10-invalid-zoom-error.json')]);
  assert.equal(run.status, 2, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.summary.status, 'error');
  assert.ok(result.summary.checks.some((item) => item.code === 'ZOOM_INVALID'));
});

test('CLI는 지원하지 않는 출력 형식에서 종료 코드 1을 반환한다', () => {
  const run = runCli([sample('01-basic-range.json'), '--format', 'xml']);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /지원하지 않는 출력 형식/);
});

test('CLI는 입력 경로가 없으면 종료 코드 1을 반환한다', () => {
  const run = runCli([]);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /입력 경로가 필요합니다/);
});

test('CLI는 알 수 없는 옵션에서 종료 코드 1을 반환한다', () => {
  const run = runCli([sample('01-basic-range.json'), '--bogus']);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /알 수 없는 옵션/);
});

test('CLI는 잘못된 JSON 입력에서 종료 코드 1을 반환한다', () => {
  const run = runCli(['-'], { input: '{ not json' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /JSON 파싱에 실패/);
});

test('CLI는 --help에서 사용법을 출력하고 종료 코드 0을 반환한다', () => {
  const run = runCli(['--help']);
  assert.equal(run.status, 0);
  assert.match(run.stdout, /사용법: node cli\.mjs/);
  assert.match(run.stdout, /--format/);
});
