import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeProject, renderJson, renderMarkdown } from '../../src/modules/monta-prep-colorspace/scripts/color/index.mjs';
import { makeProject, makeClip } from './helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', 'src/modules/monta-prep-colorspace');
const cliPath = join(root, 'scripts', 'color', 'cli.mjs');
const sampleNormal = join(root, 'samples', '01-normal-bt709.json');
const sampleWarning = join(root, 'samples', '03-range-double-conversion.json');
const sampleError = join(root, 'samples', '02-log-conversion-missing.json');

function baseInput() {
  return {
    project: makeProject(),
    clips: [makeClip()],
  };
}

test('analyzeProject 요약 카운트를 계산한다', () => {
  const report = analyzeProject({
    project: makeProject(),
    clips: [
      makeClip({ id: 'ok-1' }),
      makeClip({ id: 'warn-1', range: 'full' }),
      makeClip({ id: 'err-1', colorspace: 'unknown-space' }),
    ],
  });
  assert.equal(report.summary.total, 3);
  assert.equal(report.summary.pass, 1);
  assert.equal(report.summary.warning, 1);
  assert.equal(report.summary.error, 1);
  assert.equal(report.summary.warningReasons, 1);
  assert.equal(report.summary.errorReasons, 1);
  assert.equal(report.status, 'error');
});

test('전체 상태는 클립 상태에 따라 pass/warning/error가 된다', () => {
  const passReport = analyzeProject(baseInput());
  assert.equal(passReport.status, 'pass');

  const warningReport = analyzeProject({
    project: makeProject(),
    clips: [makeClip({ range: 'full' })],
  });
  assert.equal(warningReport.status, 'warning');

  const errorReport = analyzeProject({
    project: makeProject(),
    clips: [makeClip({ colorspace: 'unknown-space' })],
  });
  assert.equal(errorReport.status, 'error');
});

test('빈 클립 배열은 total 0과 pass로 처리한다', () => {
  const report = analyzeProject({ project: makeProject(), clips: [] });
  assert.equal(report.summary.total, 0);
  assert.equal(report.status, 'pass');
  const md = renderMarkdown(report);
  assert.match(md, /검사할 클립이 없습니다/);
});

test('잘못된 입력 객체는 TypeError를 던진다', () => {
  assert.throws(() => analyzeProject(null), TypeError);
  assert.throws(() => analyzeProject({ project: {}, clips: 'nope' }), TypeError);
  assert.throws(() => analyzeProject({ clips: [] }), TypeError);
});

test('마크다운에 제목, 요약, 클립 ID, 사유 코드가 포함된다', () => {
  const report = analyzeProject({
    project: makeProject(),
    clips: [makeClip({ id: 'clip-log-md', colorspace: 'log', transfer: 'log' })],
  });
  const md = renderMarkdown(report);
  assert.match(md, /# 몬타컷 색공간·감마 정합 검사 결과/);
  assert.match(md, /## 요약/);
  assert.match(md, /clip-log-md/);
  assert.match(md, /MISSING_LOG_CONVERSION/);
  assert.match(md, /로그 클립에 변환 경로가 없습니다/);
});

test('마크다운에 변환 계획 단계가 표시된다', () => {
  const report = analyzeProject({
    project: makeProject(),
    clips: [
      makeClip({
        id: 'clip-plan-md',
        colorspace: 'bt2020',
        transfer: 'pq',
        range: 'full',
        bitDepth: 10,
      }),
    ],
  });
  const md = renderMarkdown(report);
  assert.match(md, /transfer-decode/);
  assert.match(md, /tonemapping/);
  assert.match(md, /range-conversion/);
  assert.match(md, /bit-depth-conversion/);
  assert.match(md, /dithering/);
});

test('마크다운 표 셀의 파이프 문자를 이스케이프한다', () => {
  const report = analyzeProject({
    project: makeProject(),
    clips: [makeClip({ id: 'clip|pipe' })],
  });
  const md = renderMarkdown(report);
  assert.match(md, /clip\\\|pipe/);
});

test('JSON 직렬화 왕복 후에도 결과가 보존된다', () => {
  const report = analyzeProject({
    project: makeProject(),
    clips: [makeClip({ range: 'full' })],
  });
  const json = renderJson(report);
  const parsed = JSON.parse(json);
  assert.deepEqual(parsed, report);
});

test('CLI JSON 출력과 오류 종료 코드 1', () => {
  const result = spawnSync(process.execPath, [cliPath, sampleError, '--format', 'json'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.status, 'error');
  assert.ok(
    parsed.clips[0].reasons.some((reason) => reason.code === 'MISSING_LOG_CONVERSION'),
  );
});

test('CLI 마크다운 출력과 경고 종료 코드 0', () => {
  const result = spawnSync(
    process.execPath,
    [cliPath, sampleWarning, '--format', 'markdown'],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0);
  assert.match(result.stdout, /# 몬타컷 색공간·감마 정합 검사 결과/);
  assert.match(result.stdout, /RANGE_DOUBLE_CONVERSION/);
});

test('CLI 정상 샘플은 종료 코드 0이다', () => {
  const result = spawnSync(process.execPath, [cliPath, sampleNormal], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.status, 'pass');
});

test('CLI --out 옵션은 결과를 파일로 저장한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'montacut-check-'));
  try {
    const outPath = join(dir, 'report.md');
    const result = spawnSync(
      process.execPath,
      [cliPath, sampleWarning, '--format', 'markdown', '--out', outPath],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
    const saved = readFileSync(outPath, 'utf8');
    assert.match(saved, /RANGE_DOUBLE_CONVERSION/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI 잘못된 형식은 종료 코드 2를 반환한다', () => {
  const result = spawnSync(process.execPath, [cliPath, sampleNormal, '--format', 'xml'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /지원하지 않는 출력 형식/);
});

test('CLI 도움말은 종료 코드 0을 반환한다', () => {
  const result = spawnSync(process.execPath, [cliPath, '--help'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /사용법/);
});

test('희소 clips 배열도 빈 항목을 클립으로 분석한다', () => {
  const clips = [];
  clips[1] = makeClip({ id: 'sparse-ok' });
  const report = analyzeProject({ project: makeProject(), clips });
  assert.equal(report.summary.total, 2);
  assert.equal(report.summary.pass, 1);
  assert.equal(report.summary.error, 1);
  assert.equal(report.clips.length, 2);
  assert.equal(report.clips[0].id, 'clip-1');
  assert.ok(report.clips[0].reasons.some((reason) => reason.code === 'INVALID_CLIP'));
  assert.equal(report.clips[1].id, 'sparse-ok');
  const md = renderMarkdown(report);
  assert.match(md, /clip-1/);
  assert.match(md, /sparse-ok/);
});

test('CLI --out 값이 없으면 종료 코드 2를 반환한다', () => {
  const result = spawnSync(process.execPath, [cliPath, sampleNormal, '--out'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--out 경로가 필요합니다/);
});

test('CLI --format 값이 없으면 종료 코드 2를 반환한다', () => {
  const result = spawnSync(process.execPath, [cliPath, sampleNormal, '--format'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--format 값이 필요합니다/);
});

test('CLI 알 수 없는 옵션과 없는 입력 파일은 종료 코드 2를 반환한다', () => {
  const unknownOption = spawnSync(process.execPath, [cliPath, sampleNormal, '--bogus'], {
    encoding: 'utf8',
  });
  assert.equal(unknownOption.status, 2);
  assert.match(unknownOption.stderr, /알 수 없는 옵션/);

  const missingFile = spawnSync(
    process.execPath,
    [cliPath, join(root, 'samples', 'does-not-exist.json')],
    { encoding: 'utf8' },
  );
  assert.equal(missingFile.status, 2);
  assert.match(missingFile.stderr, /입력 파일을 읽거나 파싱하지 못했습니다/);
});

test('CLI 입력 구조가 잘못되면 종료 코드 2를 반환한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'montacut-check-'));
  try {
    const inputPath = join(dir, 'bad-input.json');
    writeFileSync(inputPath, JSON.stringify({ clips: [] }), 'utf8');
    const result = spawnSync(process.execPath, [cliPath, inputPath], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /입력 구조가 올바르지 않습니다/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
