import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs, runCli } from '../../src/modules/monta-prep-autosave/scripts/autosave/cli.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..', 'src/modules/monta-prep-autosave');
const cliPath = path.join(root, 'scripts', 'autosave', 'cli.mjs');
const normalSample = path.join(root, 'samples', 'autosave', 'normal.json');

function captureIo(extra = {}) {
  const out = [];
  const err = [];
  return {
    out,
    err,
    io: {
      stdout: (text) => out.push(text),
      stderr: (text) => err.push(text),
      ...extra,
    },
  };
}

test('parseArgs는 기본값으로 json 출력과 입력 파일을 설정한다', () => {
  const options = parseArgs(['samples/normal.json']);
  assert.deepEqual(options, {
    input: 'samples/normal.json',
    format: 'json',
    out: null,
    help: false,
  });
});

test('parseArgs는 --format과 --out을 파싱한다', () => {
  const options = parseArgs([
    'in.json',
    '--format',
    'markdown',
    '--out',
    'out.md',
  ]);
  assert.equal(options.format, 'markdown');
  assert.equal(options.out, 'out.md');
});

test('parseArgs는 --format=value 형식도 지원한다', () => {
  const options = parseArgs(['in.json', '--format=json', '--out=x.json']);
  assert.equal(options.format, 'json');
  assert.equal(options.out, 'x.json');
});

test('parseArgs는 입력 누락·알 수 없는 옵션·잘못된 형식을 거부한다', () => {
  assert.throws(() => parseArgs([]), /입력 파일 경로/);
  assert.throws(() => parseArgs(['in.json', '--bogus']), /알 수 없는 옵션/);
  assert.throws(
    () => parseArgs(['in.json', '--format', 'xml']),
    /지원하지 않는 출력 형식/,
  );
});

test('runCli는 샘플을 JSON으로 출력하고 성공 코드 0을 반환한다', () => {
  const { io, out, err } = captureIo();
  const code = runCli([normalSample], io);
  assert.equal(code, 0);
  assert.deepEqual(err, []);
  const parsed = JSON.parse(out.join(''));
  assert.equal(parsed.status, '통과');
  assert.equal(parsed.summary.recommendedId, 'normal-003');
});

test('runCli는 마크다운 요약을 출력한다', () => {
  const { io, out } = captureIo();
  const code = runCli([normalSample, '--format', 'markdown'], io);
  assert.equal(code, 0);
  const md = out.join('');
  assert.match(md, /^# 몬타컷 자동저장 복구 계획 요약/);
  assert.match(md, /normal-003/);
});

test('runCli는 표준입력(-)을 읽을 수 있다', () => {
  const input = JSON.stringify({ snapshots: [] });
  const { io, out } = captureIo({ readStdin: () => input });
  const code = runCli(['-'], io);
  assert.equal(code, 0);
  const parsed = JSON.parse(out.join(''));
  assert.equal(parsed.status, '오류');
  assert.equal(parsed.notices[0].code, '빈_목록');
});

test('runCli는 --out 파일에 결과를 쓴다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'montacut-cli-'));
  const outFile = path.join(dir, 'plan.json');
  const { io, out, err } = captureIo();
  const code = runCli([normalSample, '--out', outFile], io);
  assert.equal(code, 0);
  assert.deepEqual(err, []);
  assert.deepEqual(out, []);
  const parsed = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  assert.equal(parsed.summary.recommendedId, 'normal-003');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('runCli는 잘못된 JSON 입력에 오류 코드 1을 반환한다', () => {
  const { io, err } = captureIo({ readStdin: () => '{not json' });
  const code = runCli(['-'], io);
  assert.equal(code, 1);
  assert.match(err.join(''), /JSON을 파싱할 수 없습니다/);
});

test('runCli는 없는 입력 파일에 오류 코드 1을 반환한다', () => {
  const { io, err } = captureIo();
  const code = runCli([path.join(root, 'samples', 'autosave', 'does-not-exist.json')], io);
  assert.equal(code, 1);
  assert.match(err.join(''), /입력 파일을 읽을 수 없습니다/);
});

test('runCli는 스키마 검증 실패에 오류 코드 1을 반환한다', () => {
  const { io, err } = captureIo({
    readStdin: () => JSON.stringify({ snapshots: [], policy: { keepRecent: 0 } }),
  });
  const code = runCli(['-'], io);
  assert.equal(code, 1);
  assert.match(err.join(''), /입력 검증 실패/);
});

test('runCli는 --help로 사용법을 출력하고 0을 반환한다', () => {
  const { io, out } = captureIo();
  const code = runCli(['--help'], io);
  assert.equal(code, 0);
  assert.match(out.join(''), /사용법/);
});

test('CLI 프로세스를 직접 실행해 JSON을 얻는다', () => {
  const result = spawnSync(
    process.execPath,
    [cliPath, normalSample, '--format', 'json'],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.summary.recommendedId, 'normal-003');
});
