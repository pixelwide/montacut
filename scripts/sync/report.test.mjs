import test from 'node:test';
import assert from 'node:assert/strict';

import { analyzeSyncPlan, renderMarkdownReport, DEFAULT_POLICY } from './index.mjs';

function nonlinearInput() {
  const points = Array.from({ length: 13 }, (_, i) => {
    const t = i * 10;
    let offset;
    if (t <= 60) offset = 0.002 * t;
    else offset = 0.12 - 0.002 * (t - 60);
    if (i === 7) offset += 0.8;
    const noise = ((i % 3) - 1) * 0.0003;
    return { videoSec: t, audioSec: t + offset + noise, confidence: i === 7 ? 0.45 : 0.92 };
  });
  return {
    clipLengthSec: 120,
    policy: { ...DEFAULT_POLICY, allowedOffsetMs: 25, maxStretchPercent: 0.3, minSegmentLengthSec: 30, pitchPreserve: true },
    points,
  };
}

test('renderMarkdownReport: 제목·상태·모드를 포함한다', () => {
  const result = analyzeSyncPlan(nonlinearInput());
  assert.match(result.markdown, /# 싱크 드리프트 검사 리포트/);
  assert.match(result.markdown, /상태: \*\*warning\*\* \(경고\)/);
  assert.match(result.markdown, /권장 모드: `segmented`/);
});

test('renderMarkdownReport: 요약표에 정책과 추정값을 표시한다', () => {
  const result = analyzeSyncPlan(nonlinearInput());
  const report = result.markdown;
  assert.match(report, /\| 추정 드리프트 \(ppm\) \|/);
  assert.match(report, /\| 허용 오프셋 \(ms\) \| 25\.00 \|/);
  assert.match(report, /\| 최대 스트레치 비율 \(%\) \| 0\.3000 \|/);
  assert.match(report, /\| 최소 구간 길이 \(s\) \| 30\.00 \|/);
  assert.match(report, /\| 피치 보존 \| 예 \|/);
});

test('renderMarkdownReport: 포인트별 잔차표 헤더와 모든 포인트 행을 출력한다', () => {
  const result = analyzeSyncPlan(nonlinearInput());
  const report = result.markdown;
  assert.match(report, /## 포인트별 잔차/);
  assert.match(report, /\| # \| 영상 \(s\) \| 오디오 \(s\) \| 오프셋 \(ms\) \| 신뢰도 \| 잔차 \(ms\) \| 판정 \|/);
  const pointRows = report.split('\n').filter((line) => /^\| \d+ \|/.test(line));
  assert.ok(pointRows.length >= result.points.length);
});

test('renderMarkdownReport: 아웃라이어를 별도 표에 표시한다', () => {
  const result = analyzeSyncPlan(nonlinearInput());
  const report = result.markdown;
  assert.match(report, /## 검출된 아웃라이어/);
  assert.match(report, /\| 7 \| 70\.000 \|/);
  assert.match(report, /outlier/);
});

test('renderMarkdownReport: 구간 비교표 헤더와 구간별 행을 출력한다', () => {
  const result = analyzeSyncPlan(nonlinearInput());
  const report = result.markdown;
  assert.match(report, /## 구간 비교표/);
  assert.match(
    report,
    /\| 구간 \| 시작 \(s\) \| 끝 \(s\) \| 길이 \(s\) \| 보정 방식 \| 스트레치 비율 \| 스트레치 \(%\) \| 시작 오프셋 \(ms\) \| 끝 오프셋 \(ms\) \| 예상 잔여 오프셋 \(ms\) \| 포인트 수 \|/,
  );
  for (const segment of result.segments) {
    assert.ok(report.includes(`| ${segment.index} | ${segment.startSec.toFixed(3)} | ${segment.endSec.toFixed(3)} |`));
  }
});

test('renderMarkdownReport: 이슈 코드를 severity와 함께 나열한다', () => {
  const result = analyzeSyncPlan(nonlinearInput());
  const report = result.markdown;
  assert.match(report, /\[warning\] `OUTLIERS_DETECTED`/);
  assert.match(report, /\[warning\] `SEGMENTATION_REQUIRED`/);
});

test('renderMarkdownReport: 이슈가 없으면 "이슈 없음."을 표시한다', () => {
  const result = analyzeSyncPlan({
    clipLengthSec: 60,
    policy: { ...DEFAULT_POLICY, allowedOffsetMs: 40, minSegmentLengthSec: 10 },
    points: [0, 10, 20, 30, 40, 50, 60].map((t) => ({
      videoSec: t,
      audioSec: t + 0.12,
      confidence: 0.95,
    })),
  });
  assert.equal(result.status, 'pass');
  assert.match(result.markdown, /이슈 없음\./);
});

test('renderMarkdownReport: 오류 결과에서도 빈 표 안내를 출력한다', () => {
  const result = analyzeSyncPlan({ clipLengthSec: -1, policy: DEFAULT_POLICY, points: [] });
  const report = renderMarkdownReport(result);
  assert.match(report, /포인트 없음\./);
  assert.match(report, /구간 없음\./);
  assert.match(report, /아웃라이어 없음\./);
  assert.match(report, /상태: \*\*error\*\*/);
});
