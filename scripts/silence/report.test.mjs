import test from 'node:test';
import assert from 'node:assert/strict';
import { planCut, renderMarkdown } from './index.mjs';

function policy(overrides = {}) {
  return {
    minSilence: 0.5,
    paddingBefore: 0.1,
    paddingAfter: 0.1,
    minRemaining: 0.5,
    maxCutRatio: 0.5,
    ...overrides,
  };
}

test('마크다운 요약에 제목·이름·핵심 섹션이 포함된다', () => {
  const plan = planCut({
    name: '보고서 샘플',
    duration: 20,
    policy: policy(),
    silences: [{ start: 2, end: 4, db: -40 }],
  });
  const markdown = renderMarkdown(plan);
  assert.ok(markdown.startsWith('# 컷 계획 검사 요약'));
  assert.ok(markdown.includes('보고서 샘플'));
  for (const heading of [
    '## 요약',
    '## 정책',
    '## 컷 목록',
    '## 유지 구간',
    '## 컷 지점 매핑',
    '## 건너뜀',
    '## 검증 오류',
    '## 경고',
  ]) {
    assert.ok(markdown.includes(heading), `missing heading: ${heading}`);
  }
});

test('요약 표에 길이와 비율, 정책 값이 표시된다', () => {
  const plan = planCut({
    duration: 20,
    policy: policy({ minSilence: 0.75, maxCutRatio: 0.4 }),
    silences: [{ start: 2, end: 4, db: -40 }],
  });
  const markdown = renderMarkdown(plan);
  assert.ok(markdown.includes('| 원본 길이 | 20.000초 |'));
  assert.ok(markdown.includes('| 제거 길이 | 1.800초 |'));
  assert.ok(markdown.includes('| 절약 비율 | 9.0% |'));
  assert.ok(markdown.includes('| 최소 무음 길이 | 0.750초 |'));
  assert.ok(markdown.includes('| 최대 컷 비율 | 40.0% |'));
});

test('컷 목록과 컷 지점 매핑 행이 렌더링된다', () => {
  const plan = planCut({
    duration: 20,
    policy: policy(),
    silences: [{ start: 2, end: 4, db: -40 }],
  });
  const markdown = renderMarkdown(plan);
  assert.ok(markdown.includes('| cut-1 | 2.100~3.900초 | 1.800초 | 2.100초 | -40.0 | 0 |'));
  assert.ok(markdown.includes('| 컷 아웃 | cut-1 | 2.100초 | 2.100초 |'));
  assert.ok(markdown.includes('| 컷 인 | cut-1 | 3.900초 | 2.100초 |'));
});

test('건너뜀 사유와 오류/경고 목록이 렌더링된다', () => {
  const plan = planCut({
    duration: 10,
    policy: policy({ minSilence: 0.8 }),
    silences: [
      { start: 2, end: 2.3, db: -40 },
      { start: -1, end: 1, db: -40 },
    ],
  });
  const markdown = renderMarkdown(plan);
  assert.ok(markdown.includes('too_short'));
  assert.ok(markdown.includes('너무 짧은 무음'));
  assert.ok(markdown.includes('[negative_bound]'));
  assert.ok(markdown.includes('[too_short]'));
});

test('컷과 건너뜀이 없는 계획도 안전하게 렌더링된다', () => {
  const plan = planCut({ duration: 5, policy: policy(), silences: [] });
  const markdown = renderMarkdown(plan);
  assert.ok(markdown.includes('컷이 없습니다.'));
  assert.ok(markdown.includes('컷 지점이 없습니다.'));
  assert.ok(markdown.includes('건너뜀 없음.'));
  assert.ok(markdown.includes('없음.'));
});

test('메시지의 파이프 문자는 표 셀에서 이스케이프된다', () => {
  const plan = planCut({
    duration: 10,
    policy: policy({ minSilence: 0.5 }),
    silences: [{ start: 2, end: 2.2, db: -40 }],
  });
  plan.skipped[0].message = 'a | b';
  const markdown = renderMarkdown(plan);
  assert.ok(markdown.includes('a \\| b'));
});

test('제목 옵션으로 문서 제목을 바꿀 수 있다', () => {
  const plan = planCut({ duration: 5, policy: policy(), silences: [] });
  const markdown = renderMarkdown(plan, { title: '검수용 요약' });
  assert.ok(markdown.startsWith('# 검수용 요약'));
});

test('잘못된 계획 객체는 TypeError', () => {
  assert.throws(() => renderMarkdown(null), TypeError);
  assert.throws(() => renderMarkdown({}), TypeError);
});
