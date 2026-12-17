import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkExport } from './checker.mjs';
import { formatPlanJson, formatPlanMarkdown } from './format.mjs';
import { getSample } from './samples.mjs';

const cliPath = fileURLToPath(new URL('./cli.mjs', import.meta.url));

test('formatPlanJson: 유효한 JSON이며 계획과 왕복 동등', () => {
  const plan = checkExport(getSample('normal-inout'));
  const json = formatPlanJson(plan);
  const parsed = JSON.parse(json);
  assert.deepEqual(parsed, plan);
  assert.match(json, /\n/);
});

test('formatPlanMarkdown: 통과 요약에 상태/길이/통과 사유 포함', () => {
  const plan = checkExport(getSample('normal-inout'));
  const md = formatPlanMarkdown(plan);
  assert.match(md, /# 내보내기 정합 검사 요약: normal-inout/);
  assert.match(md, /상태: \*\*통과\*\*/);
  assert.match(md, /예상 출력 길이: 180프레임 \(6초\)/);
  assert.match(md, /없음 \(통과\)/);
  assert.match(md, /영상 1개, 오디오 1개, 자막 1개/);
});

test('formatPlanMarkdown: 경고 사유 코드와 상세를 표시', () => {
  const plan = checkExport(getSample('subtitle-misaligned'));
  const md = formatPlanMarkdown(plan);
  assert.match(md, /상태: \*\*경고\*\*/);
  assert.match(md, /자막_구간_불일치/);
  assert.match(md, /상세: `\{.*"gaps".*`/);
  assert.match(md, /문제 수: 오류 0, 경고 1/);
});

test('formatPlanMarkdown: 오류 상태와 최종 구간 없음 처리', () => {
  const plan = checkExport(getSample('inverted-inout'));
  const md = formatPlanMarkdown(plan);
  assert.match(md, /상태: \*\*오류\*\*/);
  assert.match(md, /최종 구간: 없음/);
  assert.match(md, /인아웃_역전/);
  assert.match(md, /예상 출력 길이: 0프레임 \(0초\)/);
});

test('formatPlanMarkdown: 출력 클립 표에 잘린 클립 구간 표시', () => {
  const plan = checkExport(getSample('selection-partial-overlap'));
  const md = formatPlanMarkdown(plan);
  assert.match(md, /\| 유형 \| 클립 ID \| 시작 \| 끝 \| 길이 \|/);
  assert.match(md, /\| video \| v-2 \| 200 \| 500 \| 300 \|/);
  assert.match(md, /## 선택 정보/);
  assert.match(md, /v-2 \(200~500\)/);
});

test('formatPlanMarkdown: fps가 없으면 초 표기를 생략', () => {
  const input = getSample('normal-inout');
  delete input.fps;
  const plan = checkExport(input);
  const md = formatPlanMarkdown(plan);
  assert.equal(plan.output.seconds, null);
  assert.match(md, /예상 출력 길이: 180프레임$/m);
  assert.doesNotMatch(md, /예상 출력 길이: 180프레임 \(/);
});

test('formatPlanMarkdown: 클립 ID의 파이프 문자를 이스케이프', () => {
  const input = getSample('normal-inout');
  input.tracks[0].clips[0].id = 'v|1';
  const plan = checkExport(input);
  const md = formatPlanMarkdown(plan);
  assert.match(md, /\| video \| v\\\|1 \|/);
});

test('CLI --list: 샘플 목록 출력', () => {
  const result = spawnSync(process.execPath, [cliPath, '--list'], { encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /normal-inout/);
  assert.match(result.stdout, /frame-boundary/);
});

test('CLI --sample --json: 계획 JSON 출력', () => {
  const result = spawnSync(process.execPath, [cliPath, '--sample', 'normal-inout', '--json'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.id, 'normal-inout');
  assert.equal(parsed.status, 'pass');
  assert.equal(parsed.output.frames, 180);
});

test('CLI 알 수 없는 샘플: 종료 코드 1', () => {
  const result = spawnSync(process.execPath, [cliPath, '--sample', 'no-such-sample'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /알 수 없는 샘플 ID/);
});
