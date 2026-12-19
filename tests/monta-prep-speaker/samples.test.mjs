import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze, formatJson, formatMarkdown } from '../../src/modules/monta-prep-speaker/scripts/speaker/index.mjs';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const SAMPLE_DIR = join(TEST_DIR, '..', '..', 'src/modules/monta-prep-speaker', 'samples');

function loadSample(name) {
  return JSON.parse(readFileSync(join(SAMPLE_DIR, `${name}.json`), 'utf8'));
}

function analyzeSample(name) {
  return analyze(loadSample(name));
}

function allCodes(report) {
  return report.issues.map((issue) => issue.code);
}

test('samples: 합성 샘플이 최소 8건 존재한다', () => {
  const files = readdirSync(SAMPLE_DIR).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 8, `샘플 수 ${files.length}건`);
});

test('samples/normal: 정상 샘플은 통과한다', () => {
  const report = analyzeSample('normal');
  assert.equal(report.summary.status, 'pass');
  assert.equal(report.summary.counts.errorIssues, 0);
  assert.equal(report.summary.counts.warningIssues, 0);
  assert.equal(report.summary.counts.passedSegments, 5);
  assert.equal(report.speakerStats.length, 2);
});

test('samples/time-inversion: 시간 역전과 0 이하 길이를 오류로 잡는다', () => {
  const report = analyzeSample('time-inversion');
  assert.equal(report.summary.status, 'error');
  const seg2 = report.segments.find((s) => s.id === 'seg-002');
  const seg3 = report.segments.find((s) => s.id === 'seg-003');
  assert.ok(seg2.issueCodes.includes('SEGMENT_TIME_INVERTED'));
  assert.ok(seg3.issueCodes.includes('SEGMENT_NONPOSITIVE_DURATION'));
});

test('samples/same-speaker-overlap: 같은 화자 겹침을 양쪽 세그먼트에 표시한다', () => {
  const report = analyzeSample('same-speaker-overlap');
  assert.equal(report.summary.status, 'error');
  const seg1 = report.segments.find((s) => s.id === 'seg-001');
  const seg2 = report.segments.find((s) => s.id === 'seg-002');
  assert.ok(seg1.issueCodes.includes('SAME_SPEAKER_OVERLAP'));
  assert.ok(seg2.issueCodes.includes('SAME_SPEAKER_OVERLAP'));
  assert.equal(allCodes(report).filter((c) => c === 'SAME_SPEAKER_OVERLAP').length, 2);
});

test('samples/simultaneous-speech: 다른 화자 동시 발화 구간을 경고로 표시한다', () => {
  const report = analyzeSample('simultaneous-speech');
  assert.equal(report.summary.status, 'warning');
  assert.equal(report.simultaneousRegions.length, 1);
  assert.equal(report.simultaneousRegions[0].startMs, 2500);
  assert.equal(report.simultaneousRegions[0].endMs, 4000);
  assert.ok(allCodes(report).includes('SIMULTANEOUS_SPEECH'));
});

test('samples/word-range-overflow: 단어 범위 초과와 역순을 구분해 잡는다', () => {
  const report = analyzeSample('word-range-overflow');
  assert.equal(report.summary.status, 'error');
  const seg1 = report.segments.find((s) => s.id === 'seg-001');
  const seg2 = report.segments.find((s) => s.id === 'seg-002');
  assert.ok(seg1.issueCodes.includes('WORD_TIMESTAMP_OUT_OF_RANGE'));
  assert.ok(seg2.issueCodes.includes('WORD_TIMESTAMP_REVERSED'));
});

test('samples/cut-boundary-crossing: 컷 경계를 걸치는 세그먼트를 경고로 표시한다', () => {
  const report = analyzeSample('cut-boundary-crossing');
  assert.equal(report.summary.status, 'warning');
  const crossed = report.segments
    .filter((s) => s.metrics.crossesCutBoundary)
    .map((s) => s.id);
  assert.deepEqual(crossed, ['seg-002', 'seg-004']);
  assert.equal(report.summary.counts.errorIssues, 0);
});

test('samples/low-confidence: 저신뢰 비율이 높은 세그먼트만 재검토 표시한다', () => {
  const report = analyzeSample('low-confidence');
  assert.equal(report.summary.status, 'warning');
  const flagged = report.segments
    .filter((s) => s.issueCodes.includes('LOW_CONFIDENCE_REVIEW'))
    .map((s) => s.id);
  assert.deepEqual(flagged, ['seg-001']);
  const seg1 = report.segments.find((s) => s.id === 'seg-001');
  assert.equal(seg1.metrics.lowConfidenceRatio, 1);
  assert.equal(report.summary.counts.errorIssues, 0);
});

test('samples/empty-text: 빈 텍스트와 공백만 있는 세그먼트를 오류로 잡는다', () => {
  const report = analyzeSample('empty-text');
  assert.equal(report.summary.status, 'error');
  const empty = report.segments
    .filter((s) => s.issueCodes.includes('EMPTY_TEXT'))
    .map((s) => s.id);
  assert.deepEqual(empty, ['seg-001', 'seg-002']);
  assert.equal(report.segments.find((s) => s.id === 'seg-003').status, 'pass');
});

test('samples/rapid-transition: 화자 전환 급증 구간을 경고로 표시한다', () => {
  const report = analyzeSample('rapid-transition');
  assert.equal(report.summary.status, 'warning');
  assert.ok(report.transitionStats.rapidWindows.length >= 1);
  assert.ok(report.transitionStats.rapidWindows[0].transitionCount >= 3);
  assert.ok(allCodes(report).includes('RAPID_SPEAKER_TRANSITION'));
});

test('samples/out-of-timeline: 범위 초과 오류와 최소 길이 경고를 함께 잡는다', () => {
  const report = analyzeSample('out-of-timeline');
  assert.equal(report.summary.status, 'error');
  const out = report.segments
    .filter((s) => s.issueCodes.includes('SEGMENT_OUT_OF_TIMELINE'))
    .map((s) => s.id);
  assert.deepEqual(out, ['seg-001', 'seg-003']);
  const short = report.segments.find((s) => s.id === 'seg-002');
  assert.ok(short.issueCodes.includes('SEGMENT_TOO_SHORT'));
});

test('samples: 모든 샘플이 JSON·마크다운 출력을 예외 없이 생성한다', () => {
  const files = readdirSync(SAMPLE_DIR).filter((f) => f.endsWith('.json'));
  for (const file of files) {
    const report = analyze(JSON.parse(readFileSync(join(SAMPLE_DIR, file), 'utf8')));
    const json = formatJson(report);
    const markdown = formatMarkdown(report);
    assert.doesNotThrow(() => JSON.parse(json));
    assert.ok(markdown.includes('## 세그먼트별 판정'));
    assert.ok(markdown.includes('## 화자별 발화 통계'));
  }
});
