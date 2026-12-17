import { test } from 'node:test';
import assert from 'node:assert/strict';

import { evaluatePlan, formatMarkdown } from './index.mjs';

function makeClip(overrides = {}) {
  return {
    id: 'fmt-1',
    label: '포맷 테스트 클립',
    category: 'dialogue',
    sourceSampleRate: 44100,
    sourceChannels: 1,
    sourceBitDepth: 24,
    lengthSamples: 441000,
    timelineSampleRate: 48000,
    targetBitDepth: 16,
    ...overrides,
  };
}

test('formatMarkdown 은 잘못된 입력에 예외를 던진다', () => {
  assert.throws(() => formatMarkdown(null), /evaluatePlan/);
  assert.throws(() => formatMarkdown({}), /evaluatePlan/);
});

test('formatMarkdown 은 기본 제목과 전체 요약을 출력한다', () => {
  const plan = evaluatePlan([makeClip()]);
  const markdown = formatMarkdown(plan);
  assert.ok(markdown.startsWith('# 몬타컷 오디오 리샘플 품질 검사 요약'));
  assert.ok(markdown.includes('## 전체 요약'));
  assert.ok(markdown.includes('전체 클립: **1건**'));
});

test('formatMarkdown 은 사용자 제목을 반영한다', () => {
  const plan = evaluatePlan([makeClip()]);
  const markdown = formatMarkdown(plan, { title: '사용자 지정 제목' });
  assert.ok(markdown.startsWith('# 사용자 지정 제목'));
});

test('formatMarkdown 은 등급별 건수를 한국어로 표시한다', () => {
  const plan = evaluatePlan([
    makeClip({ id: 'ok', category: 'sfx', sourceSampleRate: 48000, timelineSampleRate: 48000, sourceBitDepth: 16 }),
    makeClip({ id: 'warn' }),
    makeClip({ id: 'block', sourceSampleRate: 8000, timelineSampleRate: 96000 }),
  ]);
  const markdown = formatMarkdown(plan);
  assert.ok(markdown.includes('정상: **1건** / 주의: **1건** / 차단: **1건**'));
  assert.ok(markdown.includes('## 차단 클립'));
  assert.ok(markdown.includes('- block'));
});

test('formatMarkdown 은 클립별 판정 표에 모든 클립 ID 를 포함한다', () => {
  const plan = evaluatePlan([
    makeClip({ id: 'clip-a' }),
    makeClip({ id: 'clip-b' }),
  ]);
  const markdown = formatMarkdown(plan);
  assert.ok(markdown.includes('| ID | 구분 | 원본 | 타임라인 | 변환 비율 |'));
  assert.ok(markdown.includes('| clip-a |'));
  assert.ok(markdown.includes('| clip-b |'));
});

test('formatMarkdown 은 사유 코드와 권장 조치를 표시한다', () => {
  const plan = evaluatePlan([makeClip()]);
  const markdown = formatMarkdown(plan);
  assert.ok(markdown.includes('[비정수비변환]'));
  assert.ok(markdown.includes('[방송규격불일치]'));
  assert.ok(markdown.includes('[비트심도축소디더필요]'));
  assert.ok(markdown.includes('고품질 리샘플, 디더 적용'));
});

test('formatMarkdown 은 사유 코드 집계와 권장 조치 집계를 표시한다', () => {
  const plan = evaluatePlan([makeClip()]);
  const markdown = formatMarkdown(plan);
  assert.ok(markdown.includes('## 사유 코드 집계'));
  assert.ok(markdown.includes('## 권장 조치 집계'));
  assert.ok(markdown.includes('| 방송규격불일치 | 1 |'));
  assert.ok(markdown.includes('| 고품질 리샘플 | 1 |'));
});

test('formatMarkdown 은 파이프 문자가 포함된 ID 를 이스케이프한다', () => {
  const plan = evaluatePlan([makeClip({ id: 'pipe|clip', label: '대사 | 음악' })]);
  const markdown = formatMarkdown(plan);
  const row = markdown.split('\n').find((line) => line.startsWith('| pipe\\|clip |'));
  assert.ok(row);
  assert.equal(row.match(/(?<!\\)\|/g).length, 11);
});

test('formatMarkdown 은 빈 클립 목록을 안전하게 렌더링한다', () => {
  const plan = evaluatePlan([]);
  const markdown = formatMarkdown(plan);
  assert.ok(markdown.includes('전체 클립: **0건**'));
  assert.ok(markdown.includes('_검사할 클립이 없습니다._'));
  assert.ok(markdown.includes('_집계할 사유 코드가 없습니다._'));
  assert.ok(markdown.includes('_집계할 권장 조치가 없습니다._'));
});

test('formatMarkdown 은 입력오류 차단 클립의 빈 계산값을 대시로 표시한다', () => {
  const plan = evaluatePlan([makeClip({ id: 'bad', sourceSampleRate: 0 })]);
  const markdown = formatMarkdown(plan);
  const row = markdown.split('\n').find((line) => line.startsWith('| bad |'));
  assert.ok(row);
  assert.ok(row.includes('[입력오류]'));
  assert.ok(row.includes('원본 재요청'));
  assert.ok(row.includes('| - | - |'));
});

test('formatMarkdown 은 허용 비율·최대 길이 오차·디더 규칙 요약을 표시한다', () => {
  const plan = evaluatePlan([makeClip()], {
    allowedRatio: { min: 0.5, max: 2 },
    maxLengthErrorMs: 0.02,
    dither: { enabled: false },
  });
  const markdown = formatMarkdown(plan);
  assert.ok(markdown.includes('허용 비율: 0.5 ~ 2'));
  assert.ok(markdown.includes('최대 길이 오차: 0.02ms'));
  assert.ok(markdown.includes('디더 규칙: 사용 안 함'));
});

test('formatMarkdown 은 표 행의 열 수를 일정하게 유지한다', () => {
  const plan = evaluatePlan([
    makeClip({ id: 'pipe-2', label: '파이프|테스트' }),
  ]);
  const markdown = formatMarkdown(plan);
  const rows = markdown.split('\n').filter((line) => line.startsWith('| pipe-2 |'));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].match(/(?<!\\)\|/g).length, 11);
});
