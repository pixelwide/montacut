import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, formatJson, formatMarkdown } from './index.mjs';
import { baseInput, loadSample, makeClip, makeSentence } from './helpers.mjs';

test('formatJson: 보고서를 유효한 JSON 문자열로 직렬화한다', () => {
  const report = analyze(loadSample('normal.json'));
  const text = formatJson(report);
  assert.ok(text.endsWith('\n'));
  assert.deepEqual(JSON.parse(text), report);
});

test('formatMarkdown: 제목·전체 판정·요약 섹션을 포함한다', () => {
  const report = analyze(loadSample('normal.json'));
  const md = formatMarkdown(report);
  assert.ok(md.includes('# 대본-클립 정렬·커버리지 검사 결과'));
  assert.ok(md.includes('**통과**'));
  assert.ok(md.includes('## 요약'));
  assert.ok(md.includes('## 정책'));
  assert.ok(md.includes('## 문장별 배정'));
  assert.ok(md.includes('사유 없음(전체 통과).'));
});

test('formatMarkdown: 문장별 클립과 사유를 표에 표시한다', () => {
  const report = analyze(loadSample('shortage.json'));
  const md = formatMarkdown(report);
  assert.ok(md.includes('**오류**'));
  assert.ok(md.includes('`LENGTH_SHORTAGE`'));
  assert.ok(md.includes('길이 부족'));
  assert.ok(md.includes('c1, c2'));
  assert.ok(md.includes('## 상세 사유'));
});

test('formatMarkdown: 경고 판정과 경고 사유를 표시한다', () => {
  const report = analyze(loadSample('warning-boundary.json'));
  const md = formatMarkdown(report);
  assert.ok(md.includes('**경고**'));
  assert.ok(md.includes('`TOLERANCE_BOUNDARY`'));
  assert.ok(md.includes('허용 오차 근접'));
});

test('formatMarkdown: 셀 안의 파이프 문자를 이스케이프한다', () => {
  const report = analyze(
    baseInput({
      title: '제목|파이프',
      sentences: [makeSentence('s1', 4, ['a'], { speaker: '화자|이름' })],
    }),
  );
  const md = formatMarkdown(report);
  assert.ok(md.includes('제목|파이프'));
  assert.ok(md.includes('화자\\|이름'));
});

test('formatMarkdown: 미배정 클립 목록을 표시한다', () => {
  const report = analyze(loadSample('normal.json'));
  const md = formatMarkdown(report);
  assert.ok(md.includes('## 미배정 클립'));
  assert.ok(md.includes('`c4`'));
});

test('formatMarkdown: 문장이 없을 때 안내 문구를 출력한다', () => {
  const report = analyze({ sentences: [], clips: [] });
  const md = formatMarkdown(report);
  assert.ok(md.includes('문장이 없습니다.'));
});

test('formatMarkdown: 중복 배정 오류를 문장별로 표시한다', () => {
  const report = analyze(loadSample('duplicate-assignment.json'));
  const md = formatMarkdown(report);
  assert.ok(md.includes('DUPLICATE_CLIP_ASSIGNMENT(클립 중복 배정)'));
  assert.ok(md.includes('| 문장 | 화자 |'));
});
