import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectPlan, renderMarkdown } from './index.mjs';
import { runCli } from './cli.mjs';

function media(id, duration, extra = {}) {
  return { id, type: 'media', start: 0, duration, speed: 1, ...extra };
}

function ref(id, sequenceId, extra = {}) {
  return { id, type: 'sequence', sequenceId, start: 0, speed: 1, ...extra };
}

function seq(id, clips, extra = {}) {
  return { id, name: id, clips, ...extra };
}

function capture() {
  let stdout = '';
  let stderr = '';
  return {
    io: {
      stdout: { write: (chunk) => { stdout += chunk; } },
      stderr: { write: (chunk) => { stderr += chunk; } },
    },
    get stdout() { return stdout; },
    get stderr() { return stderr; },
  };
}

test('renderMarkdown은 통과 상태를 한국어로 표시한다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [seq('main', [media('m1', 3)])],
  });
  const md = renderMarkdown(report);
  assert.match(md, /판정: \*\*통과\*\*/);
  assert.match(md, /이슈가 없습니다/);
});

test('renderMarkdown은 오류 상태와 이슈 코드/라벨을 표시한다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [seq('main', [ref('r1', 'ghost')])],
  });
  const md = renderMarkdown(report);
  assert.match(md, /판정: \*\*오류\*\*/);
  assert.match(md, /MISSING_SEQUENCE/);
  assert.match(md, /존재하지 않는 시퀀스 참조/);
});

test('renderMarkdown은 순환 경로를 표시한다', () => {
  const report = inspectPlan({
    roots: ['a'],
    sequences: [seq('a', [ref('ab', 'b')]), seq('b', [ref('ba', 'a')])],
  });
  const md = renderMarkdown(report);
  assert.match(md, /a → b → a/);
  assert.match(md, /간접/);
});

test('renderMarkdown은 시퀀스 목록 표를 출력한다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [seq('main', [media('m1', 4)]), seq('unused', [media('u1', 1)])],
  });
  const md = renderMarkdown(report);
  assert.match(md, /\| ID \| 이름 \| 깊이 \|/);
  assert.match(md, /\| main \| main \|/);
  assert.match(md, /\| unused \| unused \|/);
  assert.match(md, /고아/);
});

test('renderMarkdown은 루트 펼친 타임라인 표를 출력한다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [seq('main', [media('m1', 6, { start: 2, speed: 2 })])],
  });
  const md = renderMarkdown(report);
  assert.match(md, /## 펼친 타임라인 \(루트\)/);
  assert.match(md, /### main/);
  assert.match(md, /3\.000초/);
  assert.match(md, /2x/);
});

test('renderMarkdown은 빈 루트/빈 시퀀스를 안전하게 표시한다', () => {
  const report = inspectPlan({
    roots: ['main'],
    sequences: [seq('main', [])],
  });
  const md = renderMarkdown(report);
  assert.match(md, /펼친 미디어 클립이 없습니다/);
  assert.match(md, /EMPTY_SEQUENCE/);
});

test('renderMarkdown은 잘못된 보고서에 TypeError를 던진다', () => {
  assert.throws(() => renderMarkdown(null), TypeError);
  assert.throws(() => renderMarkdown('nope'), TypeError);
});

test('CLI는 JSON 형식으로 보고서를 출력한다', () => {
  const c = capture();
  const exitCode = runCli(['scripts/nested/samples/normal-nesting.json'], c.io);
  assert.equal(exitCode, 0);
  const parsed = JSON.parse(c.stdout);
  assert.equal(parsed.status, 'pass');
  assert.equal(parsed.summary.totalDuration, 15);
});

test('CLI는 마크다운 형식으로 요약을 출력한다', () => {
  const c = capture();
  const exitCode = runCli(['scripts/nested/samples/direct-cycle.json', '--format', 'md'], c.io);
  assert.equal(exitCode, 0);
  assert.match(c.stdout, /^# 몬타컷 중첩 시퀀스 검사 결과/);
  assert.match(c.stdout, /SELF_REFERENCE/);
  assert.match(c.stdout, /loop → loop/);
});

test('CLI --max-depth가 깊이 판정을 바꾼다', () => {
  const c = capture();
  const exitCode = runCli(['scripts/nested/samples/normal-nesting.json', '--max-depth', '1'], c.io);
  assert.equal(exitCode, 0);
  const parsed = JSON.parse(c.stdout);
  assert.equal(parsed.status, 'warning');
  assert.ok(parsed.issues.some((issue) => issue.code === 'DEPTH_EXCEEDED'));
});

test('CLI --out은 결과를 파일로 저장한다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-montanested-'));
  const outFile = path.join(dir, 'report.md');
  const c = capture();
  const exitCode = runCli(['scripts/nested/samples/orphan.json', '--format=md', `--out=${outFile}`], c.io);
  assert.equal(exitCode, 0);
  assert.equal(c.stdout, '');
  const written = fs.readFileSync(outFile, 'utf8');
  assert.match(written, /ORPHAN_SEQUENCE/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('CLI --help는 도움말을 출력하고 0으로 끝난다', () => {
  const c = capture();
  const exitCode = runCli(['--help'], c.io);
  assert.equal(exitCode, 0);
  assert.match(c.stdout, /--format json\|md/);
});

test('CLI는 입력 파일이 없으면 1을 반환한다', () => {
  const c = capture();
  assert.equal(runCli([], c.io), 1);
  assert.match(c.stderr, /입력 파일이 필요합니다/);
});

test('CLI는 지원하지 않는 형식에 1을 반환한다', () => {
  const c = capture();
  assert.equal(runCli(['scripts/nested/samples/normal-nesting.json', '--format', 'xml'], c.io), 1);
  assert.match(c.stderr, /지원하지 않는 형식/);
});

test('CLI는 존재하지 않는 파일에 1을 반환한다', () => {
  const c = capture();
  assert.equal(runCli(['scripts/nested/samples/does-not-exist.json'], c.io), 1);
  assert.match(c.stderr, /입력 JSON을 읽지 못했습니다/);
});

test('CLI는 잘못된 JSON에 1을 반환한다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-montanested-'));
  const file = path.join(dir, 'bad.json');
  fs.writeFileSync(file, '{not json', 'utf8');
  const c = capture();
  assert.equal(runCli([file], c.io), 1);
  assert.match(c.stderr, /입력 JSON을 읽지 못했습니다/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('CLI는 잘못된 계획 구조에 1을 반환한다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-montanested-'));
  const file = path.join(dir, 'bad-plan.json');
  fs.writeFileSync(file, JSON.stringify({ sequences: 'nope' }), 'utf8');
  const c = capture();
  assert.equal(runCli([file], c.io), 1);
  assert.match(c.stderr, /계획 검사에 실패했습니다/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('CLI는 알 수 없는 인자에 1을 반환한다', () => {
  const c = capture();
  assert.equal(runCli(['scripts/nested/samples/normal-nesting.json', '--bogus'], c.io), 1);
  assert.match(c.stderr, /알 수 없는 인자/);
});
