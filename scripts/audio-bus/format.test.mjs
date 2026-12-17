import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeBusMatrix } from './analyzer.mjs';
import {
  formatBatchMarkdown,
  formatResultJson,
  formatResultMarkdown,
} from './format.mjs';
import { SAMPLES, getSample } from './samples.mjs';

test('formatResultJson은 파싱 가능한 pretty JSON을 만든다', () => {
  const result = analyzeBusMatrix(getSample('normal'));
  const json = formatResultJson(result);
  assert.equal(json, JSON.stringify(result, null, 2));
  assert.deepEqual(JSON.parse(json), result);
});

test('formatResultMarkdown은 핵심 섹션과 상태를 출력한다', () => {
  const result = analyzeBusMatrix(getSample('normal'));
  const md = formatResultMarkdown(result);
  assert.ok(md.includes('# 멀티트랙 버스·라우팅 정합 검사 결과: normal'));
  assert.ok(md.includes('판정: **통과**'));
  assert.ok(md.includes('| 구분 | 코드 | 사유 | 대상 |'));
  assert.ok(md.includes('## 실제 들리는 트랙'));
  assert.ok(md.includes('가청: t_vocal, t_guitar'));
  assert.ok(md.includes('## 마스터 피크'));
  assert.ok(md.includes('클리핑 위험: 없음'));
});

test('formatResultMarkdown은 오류/경고와 순환 경로를 표시한다', () => {
  const result = analyzeBusMatrix(getSample('cycle'));
  const md = formatResultMarkdown(result);
  assert.ok(md.includes('판정: **오류**'));
  assert.ok(md.includes('CYCLE_ROUTING'));
  assert.ok(md.includes('## 순환 경로'));
  assert.ok(md.includes('busA → busB → busA'));
});

test('formatResultMarkdown은 클리핑 경고를 표시한다', () => {
  const result = analyzeBusMatrix(getSample('clipping-risk'));
  const md = formatResultMarkdown(result);
  assert.ok(md.includes('판정: **경고**'));
  assert.ok(md.includes('CLIPPING_RISK'));
  assert.ok(md.includes('클리핑 위험: 있음'));
});

test('formatResultMarkdown은 셀의 파이프 문자를 이스케이프한다', () => {
  const result = analyzeBusMatrix(getSample('normal'));
  result.findings[0].message = '파이프 | 문자 테스트';
  const md = formatResultMarkdown(result);
  assert.ok(md.includes('파이프 \\| 문자 테스트'));
});

test('formatBatchMarkdown은 요약 표와 모든 샘플을 포함한다', () => {
  const results = SAMPLES.map((sample) => analyzeBusMatrix(sample));
  const md = formatBatchMarkdown(results);
  assert.ok(md.includes('# 멀티트랙 버스·라우팅 정합 검사 요약'));
  assert.ok(md.includes('| 샘플 | 이름 | 판정 | 오류 | 경고 | 통과 | 가청 트랙 | 최대 피크 | 클리핑 위험 |'));
  for (const sample of SAMPLES) {
    assert.ok(md.includes(`\`${sample.id}\``));
    assert.ok(md.includes(`# 멀티트랙 버스·라우팅 정합 검사 결과: ${sample.id}`));
  }
});

test('formatResultMarkdown은 헤드룸 측정 불가를 처리한다', () => {
  const result = analyzeBusMatrix(getSample('empty-routing'));
  const md = formatResultMarkdown(result);
  assert.ok(md.includes('헤드룸: 측정 불가'));
});
