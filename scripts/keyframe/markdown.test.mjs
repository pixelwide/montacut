import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, sampleKeyframes } from './index.mjs';

const linearResult = sampleKeyframes(
  [
    { time: 0, value: 0.2, easing: 'linear' },
    { time: 2, value: 0.8, easing: 'linear' },
  ],
  [0, 1, 2],
  { property: 'opacity', range: { min: 0, max: 1 } },
);

test('마크다운 요약은 제목과 요약 지표를 포함한다', () => {
  const markdown = renderMarkdown(linearResult, { title: '선형 테스트' });
  assert.match(markdown, /^# 선형 테스트\n/);
  assert.match(markdown, /- 속성: `opacity`/);
  assert.match(markdown, /- 키프레임 수: 2/);
  assert.match(markdown, /- 샘플 수: 3/);
  assert.match(markdown, /- 경고 수: 0/);
  assert.match(markdown, /- 허용 범위: 0 ~ 1/);
});

test('마크다운 요약은 키프레임 표와 샘플 표를 렌더링한다', () => {
  const markdown = renderMarkdown(linearResult);
  assert.match(markdown, /## 키프레임/);
  assert.match(markdown, /\| # \| 시각\(초\) \| 값 \| 이징 \| 원본 인덱스 \|/);
  assert.match(markdown, /## 샘플별 계산값/);
  assert.match(markdown, /\| # \| 시각\(초\) \| 계산값 \| 원시값 \| 클램프 \| 외삽 \| 적용 구간 \| 적용 이징 \| 경고 코드 \|/);
  assert.match(markdown, /\| 0 \| 0 \| 0\.2 \| 0\.2 \| 아니오 \| 아니오 \| 키 지점 \(0초\) \| linear \| - \|/);
  assert.match(markdown, /\| 1 \| 1 \| 0\.5 \| 0\.5 \| 아니오 \| 아니오 \| 0~2초 \(보간\) \| linear \| - \|/);
});

test('경고가 없으면 경고 없음으로 표시한다', () => {
  const markdown = renderMarkdown(linearResult);
  assert.match(markdown, /## 경고 목록/);
  assert.match(markdown, /- 경고 없음/);
});

test('중복 키 경고 코드와 한국어 사유가 마크다운에 포함된다', () => {
  const result = sampleKeyframes(
    [
      { time: 0, value: 0 },
      { time: 1, value: 1 },
      { time: 1, value: 2 },
    ],
    [0.5, 1],
  );
  const markdown = renderMarkdown(result, { title: '중복 키' });
  assert.match(markdown, /DUPLICATE_KEY_TIME/);
  assert.match(markdown, /뒤에 입력된 키를 우선 적용/);
  assert.match(markdown, /경고 수: 1/);
});

test('클램프 샘플은 예로 표시되고 VALUE_CLAMPED 경고가 포함된다', () => {
  const result = sampleKeyframes(
    [
      { time: 0, value: 0 },
      { time: 1, value: 2 },
    ],
    [0.75],
    { range: { min: 0, max: 1 }, property: 'opacity' },
  );
  const markdown = renderMarkdown(result);
  assert.match(markdown, /VALUE_CLAMPED/);
  assert.match(markdown, /클램프/);
  assert.match(markdown, /허용 범위 0~1를 벗어나/);
  assert.match(markdown, /\| 0 \| 0\.75 \| 1 \| 1\.5 \| 예 \| 아니오 \|/);
});

test('외삽 경고와 적용 구간이 마크다운에 표시된다', () => {
  const result = sampleKeyframes(
    [
      { time: 1, value: 0.25 },
      { time: 2, value: 0.75 },
    ],
    [0, 3],
  );
  const markdown = renderMarkdown(result);
  assert.match(markdown, /EXTRAPOLATION_BEFORE/);
  assert.match(markdown, /EXTRAPOLATION_AFTER/);
  assert.match(markdown, /첫 키 이전 \(1초 고정\)/);
  assert.match(markdown, /마지막 키 이후 \(2초 고정\)/);
  assert.match(markdown, /첫 키프레임 이전 시각/);
});

test('잘못된 베지어 제어점 경고가 마크다운에 표시된다', () => {
  const result = sampleKeyframes(
    [
      { time: 0, value: 0, easing: { type: 'cubic-bezier', points: [2, 0, 0.5, 1] } },
      { time: 1, value: 10 },
    ],
    [0.5],
  );
  const markdown = renderMarkdown(result);
  assert.match(markdown, /INVALID_BEZIER_CONTROL_POINT/);
  assert.match(markdown, /선형 보간으로 대체/);
  assert.match(markdown, /linear \(요청: cubic-bezier, 대체\)/);
});

test('마크다운 셀의 파이프 문자를 이스케이프한다', () => {
  const result = sampleKeyframes(
    [
      { time: 0, value: 0 },
      { time: 1, value: 1 },
    ],
    [0.5],
    { property: 'opacity|alpha' },
  );
  const markdown = renderMarkdown(result);
  assert.match(markdown, /opacity\\\|alpha/);
});

test('renderMarkdown은 결과 객체가 아니면 TypeError를 던진다', () => {
  assert.throws(() => renderMarkdown(null), TypeError);
  assert.throws(() => renderMarkdown({}), TypeError);
});
