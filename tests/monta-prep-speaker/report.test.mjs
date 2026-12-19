import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, formatJson, formatMarkdown } from '../../src/modules/monta-prep-speaker/scripts/speaker/index.mjs';
import { baseInput, makeSegment, makeWord } from './helpers.mjs';

test('analyze: 정상 입력은 pass 로 판정하고 모든 세그먼트가 통과한다', () => {
  const report = analyze(baseInput());
  assert.equal(report.summary.status, 'pass');
  assert.equal(report.summary.counts.segments, 2);
  assert.equal(report.summary.counts.passedSegments, 2);
  assert.equal(report.summary.counts.errorIssues, 0);
  assert.equal(report.summary.counts.warningIssues, 0);
  assert.deepEqual(report.issues, []);
});

test('analyze: 세그먼트별 판정에 시간·화자·상태·사유 코드·지표가 포함된다', () => {
  const report = analyze(baseInput());
  const segment = report.segments[0];
  assert.equal(segment.id, 'seg-001');
  assert.equal(segment.startMs, 1000);
  assert.equal(segment.endMs, 3000);
  assert.equal(segment.durationMs, 2000);
  assert.equal(segment.speakerId, 'S1');
  assert.equal(segment.status, 'pass');
  assert.deepEqual(segment.issueCodes, []);
  assert.equal(segment.metrics.wordCount, 1);
  assert.equal(segment.metrics.lowConfidenceWordCount, 0);
  assert.equal(segment.metrics.lowConfidenceRatio, 0);
  assert.equal(segment.metrics.crossesCutBoundary, false);
  assert.deepEqual(segment.metrics.simultaneousWith, []);
});

test('analyze: 오류가 하나라도 있으면 전체 상태는 error', () => {
  const input = baseInput({
    segments: [
      makeSegment('seg-001', 3000, 2000, 'S1', '역전', [
        makeWord('역전', 2000, 2900, 0.9),
      ]),
    ],
  });
  const report = analyze(input);
  assert.equal(report.summary.status, 'error');
  assert.equal(report.segments[0].status, 'error');
  assert.ok(report.segments[0].issueCodes.includes('SEGMENT_TIME_INVERTED'));
});

test('analyze: 경고만 있으면 전체 상태는 warning', () => {
  const input = baseInput({
    timeline: { durationMs: 10000, cutBoundariesMs: [2000] },
    segments: [
      makeSegment('seg-001', 1000, 3000, 'S1', '경계를 걸칩니다.', [
        makeWord('경계를', 1000, 1600, 0.95),
        makeWord('걸칩니다.', 1700, 2900, 0.95),
      ]),
    ],
  });
  const report = analyze(input);
  assert.equal(report.summary.status, 'warning');
  assert.equal(report.segments[0].status, 'warning');
  assert.equal(report.segments[0].metrics.crossesCutBoundary, true);
});

test('analyze: 화자별 발화 시간과 겹침 시간을 계산한다', () => {
  const input = baseInput({
    segments: [
      makeSegment('seg-001', 1000, 3000, 'S1', '하나'),
      makeSegment('seg-002', 2500, 4000, 'S1', '둘'),
      makeSegment('seg-003', 5000, 6500, 'S2', '셋'),
    ],
  });
  const report = analyze(input);
  const s1 = report.speakerStats.find((s) => s.speakerId === 'S1');
  const s2 = report.speakerStats.find((s) => s.speakerId === 'S2');
  assert.equal(s1.segmentCount, 2);
  assert.equal(s1.speechMs, 3500);
  assert.equal(s1.unionSpeechMs, 3000);
  assert.equal(s1.overlapMs, 500);
  assert.equal(s2.segmentCount, 1);
  assert.equal(s2.speechMs, 1500);
});

test('analyze: 화자별 전환 관여 횟수와 발화 시작 횟수를 계산한다', () => {
  const input = baseInput({
    segments: [
      makeSegment('seg-001', 1000, 2000, 'S1', '하나'),
      makeSegment('seg-002', 2500, 3500, 'S2', '둘'),
      makeSegment('seg-003', 4000, 5000, 'S1', '셋'),
      makeSegment('seg-004', 5500, 6500, 'S2', '넷'),
    ],
  });
  const report = analyze(input);
  const s1 = report.speakerStats.find((s) => s.speakerId === 'S1');
  const s2 = report.speakerStats.find((s) => s.speakerId === 'S2');
  assert.equal(report.transitionStats.totalTransitions, 3);
  assert.equal(s1.transitionCount, 3);
  assert.equal(s1.turnStartCount, 1);
  assert.equal(s2.transitionCount, 3);
  assert.equal(s2.turnStartCount, 2);
});

test('analyze: 동시 발화 구간과 세그먼트 지표 simultaneousWith 를 채운다', () => {
  const input = baseInput({
    segments: [
      makeSegment('seg-001', 1000, 4000, 'S1', '하나'),
      makeSegment('seg-002', 2500, 5500, 'S2', '둘'),
    ],
  });
  const report = analyze(input);
  assert.equal(report.simultaneousRegions.length, 1);
  assert.deepEqual(report.simultaneousRegions[0].segmentIds, ['seg-001', 'seg-002']);
  assert.deepEqual(report.segments[0].metrics.simultaneousWith, ['seg-002']);
  assert.deepEqual(report.segments[1].metrics.simultaneousWith, ['seg-001']);
  assert.equal(report.summary.status, 'warning');
});

test('analyze: 전체 공통 이슈는 segmentId null 로 issues 에 포함된다', () => {
  const input = baseInput({
    policy: { maxSpeakers: 1 },
  });
  const report = analyze(input);
  const globalIssue = report.issues.find((i) => i.code === 'TOO_MANY_SPEAKERS');
  assert.ok(globalIssue);
  assert.equal(globalIssue.segmentId, null);
  assert.equal(report.summary.status, 'warning');
});

test('analyze: 세그먼트가 없어도 pass 보고서와 마크다운을 만든다', () => {
  const report = analyze(baseInput({ segments: [] }));
  assert.equal(report.summary.status, 'pass');
  assert.equal(report.summary.counts.segments, 0);
  assert.deepEqual(report.speakerStats, []);
  assert.deepEqual(report.issues, []);
  const markdown = formatMarkdown(report);
  assert.match(markdown, /화자가 없습니다\./);
  assert.match(markdown, /세그먼트가 없습니다\./);
  assert.match(markdown, /오류·경고가 없습니다\./);
});

test('analyze: 길이 0 이하 세그먼트는 발화 시간·전환 통계에 반영하지 않는다', () => {
  const input = baseInput({
    segments: [
      makeSegment('seg-001', 1000, 2000, 'S1', '정상'),
      makeSegment('seg-002', 3000, 3000, 'S2', '영길이'),
      makeSegment('seg-003', 4000, 3500, 'S2', '역전'),
    ],
  });
  const report = analyze(input);
  const s1 = report.speakerStats.find((s) => s.speakerId === 'S1');
  const s2 = report.speakerStats.find((s) => s.speakerId === 'S2');
  assert.equal(s1.speechMs, 1000);
  assert.equal(s2.speechMs, 0);
  assert.equal(s2.unionSpeechMs, 0);
  assert.equal(report.transitionStats.totalTransitions, 0);
  assert.equal(report.summary.status, 'error');
});

test('analyze: 중복 ID 는 양쪽 세그먼트에 오류를 붙이고 전체 상태를 error 로 만든다', () => {
  const input = baseInput({
    segments: [
      makeSegment('seg-001', 1000, 2000, 'S1', '하나'),
      makeSegment('seg-001', 3000, 4000, 'S1', '둘'),
    ],
  });
  const report = analyze(input);
  assert.equal(report.summary.status, 'error');
  assert.ok(
    report.segments.every((s) => s.issueCodes.includes('DUPLICATE_SEGMENT_ID')),
  );
});

test('analyze: 빠른 화자 전환 구간이 transitionStats.rapidWindows 에 기록된다', () => {
  const input = baseInput({
    policy: { transitionWindowMs: 5000, maxTransitionsPerWindow: 2 },
    segments: [
      makeSegment('seg-001', 1000, 1600, 'S1', '1'),
      makeSegment('seg-002', 1700, 2300, 'S2', '2'),
      makeSegment('seg-003', 2400, 3000, 'S1', '3'),
    ],
  });
  const report = analyze(input);
  assert.equal(report.transitionStats.rapidWindows.length, 1);
  assert.equal(report.transitionStats.rapidWindows[0].transitionCount, 2);
  assert.ok(
    report.segments.every((s) =>
      s.issueCodes.includes('RAPID_SPEAKER_TRANSITION'),
    ),
  );
});

test('formatMarkdown: 필수 섹션과 화자별 통계, 판정 요약을 포함한다', () => {
  const report = analyze(baseInput());
  const markdown = formatMarkdown(report);
  assert.match(markdown, /^# 테스트 입력/m);
  assert.match(markdown, /## 화자별 발화 통계/);
  assert.match(markdown, /## 동시 발화 구간/);
  assert.match(markdown, /## 화자 전환 급증 구간/);
  assert.match(markdown, /## 세그먼트별 판정/);
  assert.match(markdown, /## 오류·경고 상세/);
  assert.match(markdown, /전체 판정: \*\*통과\*\* \(pass\)/);
  assert.match(markdown, /\| S1 \| 1 \| 2000 \| 2\.00 \|/);
  assert.match(markdown, /오류·경고가 없습니다\./);
});

test('formatMarkdown: 이슈 상세와 사유 코드를 한국어 라벨과 함께 출력한다', () => {
  const input = baseInput({
    segments: [makeSegment('seg-001', 1000, 2000, 'S1', '')],
  });
  const markdown = formatMarkdown(analyze(input));
  assert.match(markdown, /\[오류\] seg-001 `EMPTY_TEXT` \(빈 텍스트\)/);
  assert.match(markdown, /전체 판정: \*\*오류\*\* \(error\)/);
});

test('formatMarkdown: 셀 안의 파이프와 줄바꿈을 이스케이프한다', () => {
  const input = baseInput({
    segments: [
      makeSegment('seg-001', 1000, 2000, 'S1', '파이프 | 문자\n줄바꿈'),
    ],
  });
  const markdown = formatMarkdown(analyze(input));
  assert.match(markdown, /파이프 \\\| 문자 줄바꿈/);
});

test('formatJson: 유효한 JSON 문자열이며 analyze 결과와 동일하다', () => {
  const report = analyze(baseInput());
  const json = formatJson(report);
  assert.ok(json.endsWith('\n'));
  assert.deepEqual(JSON.parse(json), report);
});
