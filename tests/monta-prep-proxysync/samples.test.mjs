import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeBatch, analyzeCase, renderMarkdownReport } from '../../src/modules/monta-prep-proxysync/scripts/proxy-sync/index.mjs';
import { SAMPLES } from '../../src/modules/monta-prep-proxysync/samples/samples.mjs';
import { codesOf, itemOf } from './helpers.mjs';

test('합성 샘플은 최소 8건이다', () => {
  assert.ok(SAMPLES.length >= 8, `샘플 수 ${SAMPLES.length}`);
});

test('필수 시나리오 샘플이 모두 존재한다', () => {
  const ids = SAMPLES.map((sample) => sample.id);
  assert.ok(ids.includes('case-01-normal'));
  assert.ok(ids.includes('case-02-duration-exceeded'));
  assert.ok(ids.includes('case-03-samplerate-convert'));
  assert.ok(ids.includes('case-04-samplerate-rounding-error'));
  assert.ok(ids.includes('case-05-channel-downmix-missing'));
  assert.ok(ids.includes('case-08-timecode-mismatch'));
  assert.ok(ids.includes('case-09-frame-misalignment'));
  assert.ok(ids.includes('case-10-padding-needed'));
  assert.ok(ids.includes('case-11-empty-input'));
});

test('모든 합성 샘플이 기대 판정과 사유 코드와 일치한다', () => {
  for (const sample of SAMPLES) {
    const { expected, ...input } = sample;
    const result = analyzeCase(input);
    assert.equal(result.status, expected.status, `${sample.id} 판정 불일치`);
    const codes = codesOf(result);
    for (const code of expected.mustInclude) {
      assert.ok(codes.includes(code), `${sample.id}에 ${code} 코드가 없습니다: ${codes.join(', ')}`);
    }
    for (const code of expected.mustNotInclude) {
      assert.ok(!codes.includes(code), `${sample.id}에 ${code} 코드가 있으면 안 됩니다`);
    }
  }
});

test('샘플 일괄 분석 결과가 12건이며 요약 집계가 맞다', () => {
  const inputs = SAMPLES.map(({ expected, ...rest }) => rest);
  const batch = analyzeBatch(inputs);
  assert.equal(batch.summary.totalCases, 12);
  assert.equal(batch.overallStatus, '오류');
  assert.equal(batch.summary.caseStatusCounts['통과'], 3);
  assert.equal(batch.summary.caseStatusCounts['경고'], 1);
  assert.equal(batch.summary.caseStatusCounts['오류'], 8);
  assert.equal(batch.results.length, 12);
});

test('정상 샘플은 모든 항목이 통과하고 오류·경고가 없다', () => {
  const sample = SAMPLES.find((s) => s.id === 'case-01-normal');
  const { expected, ...input } = sample;
  const result = analyzeCase(input);
  assert.equal(result.counts['통과'], 7);
  assert.equal(result.counts['경고'], 0);
  assert.equal(result.counts['오류'], 0);
});

test('샘플레이트 변환 샘플은 반올림 오차 0.05샘플로 통과한다', () => {
  const sample = SAMPLES.find((s) => s.id === 'case-03-samplerate-convert');
  const { expected, ...input } = sample;
  const result = analyzeCase(input);
  const item = itemOf(result, 'sampleRate');
  assert.equal(item.code, '샘플레이트_변환_정상');
  assert.equal(item.details.roundingErrorSamples, 0.05);
  assert.equal(result.metrics.sampleRoundingError, 0.05);
});

test('채널 다운믹스 누락 샘플은 누락 채널 R을 보고한다', () => {
  const sample = SAMPLES.find((s) => s.id === 'case-05-channel-downmix-missing');
  const { expected, ...input } = sample;
  const result = analyzeCase(input);
  const item = itemOf(result, 'channels');
  assert.equal(item.code, '채널_다운믹스_누락');
  assert.deepEqual(item.details.missing, ['R']);
  assert.equal(result.metrics.channelCountDelta, -4);
});

test('타임코드 불일치 샘플은 1000ms 차이를 기록한다', () => {
  const sample = SAMPLES.find((s) => s.id === 'case-08-timecode-mismatch');
  const { expected, ...input } = sample;
  const result = analyzeCase(input);
  const item = itemOf(result, 'timecode');
  assert.equal(item.code, '타임코드_불일치');
  assert.equal(item.details.diffMs, 1000);
  assert.equal(result.metrics.timecodeDiffMs, 1000);
});

test('프레임 비정렬 샘플은 정렬 오프셋 10ms를 기록한다', () => {
  const sample = SAMPLES.find((s) => s.id === 'case-09-frame-misalignment');
  const { expected, ...input } = sample;
  const result = analyzeCase(input);
  const item = itemOf(result, 'frameAlignment');
  assert.equal(item.code, '프레임_경계_비정렬');
  assert.equal(item.details.alignmentOffsetMs, 10);
  assert.equal(result.metrics.frameAlignmentOffsetMs, 10);
});

test('패딩 필요 샘플은 40ms·1920샘플 패딩을 계산한다', () => {
  const sample = SAMPLES.find((s) => s.id === 'case-10-padding-needed');
  const { expected, ...input } = sample;
  const result = analyzeCase(input);
  assert.equal(result.status, '경고');
  assert.equal(result.metrics.paddingNeededMs, 40);
  assert.equal(result.metrics.paddingNeededSamples, 1920);
});

test('빈 입력 샘플은 입력_누락 오류를 반환한다', () => {
  const sample = SAMPLES.find((s) => s.id === 'case-11-empty-input');
  const { expected, ...input } = sample;
  const result = analyzeCase(input);
  assert.equal(result.status, '오류');
  assert.equal(result.items[0].code, '입력_누락');
  assert.equal(result.metrics.durationDiffMs, null);
});

test('전체 샘플 마크다운 보고서에 모든 케이스 ID가 나타난다', () => {
  const inputs = SAMPLES.map(({ expected, ...rest }) => rest);
  const md = renderMarkdownReport(analyzeBatch(inputs));
  for (const sample of SAMPLES) {
    assert.ok(md.includes(sample.id), `${sample.id}가 마크다운에 없습니다`);
  }
  assert.match(md, /무음_패딩_필요/);
  assert.match(md, /샘플레이트_반올림_오차/);
});
