import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeBatch, analyzeCase, renderMarkdownReport } from '../../src/modules/monta-prep-proxysync/scripts/proxy-sync/index.mjs';
import { makeCase, makeMedia, codesOf, itemOf } from './helpers.mjs';

test('analyzeCase: 정상 케이스는 7개 항목 모두 통과한다', () => {
  const result = analyzeCase(makeCase({ id: 'ok-1', label: '정상' }));
  assert.equal(result.id, 'ok-1');
  assert.equal(result.label, '정상');
  assert.equal(result.status, '통과');
  assert.equal(result.items.length, 7);
  assert.equal(result.counts['통과'], 7);
  assert.equal(result.counts['경고'], 0);
  assert.equal(result.counts['오류'], 0);
  assert.equal(result.metrics.durationDiffMs, 0);
  assert.equal(result.metrics.paddingNeededSamples, 0);
});

test('analyzeCase: 오류 항목이 있으면 전체 판정이 오류다', () => {
  const result = analyzeCase(
    makeCase({
      proxy: { durationMs: 10100 },
      policy: { maxDurationDiffMs: 20 },
    }),
  );
  assert.equal(result.status, '오류');
  assert.equal(result.counts['오류'], 1);
  assert.ok(codesOf(result).includes('길이_차이_초과'));
});

test('analyzeCase: 경고만 있으면 전체 판정이 경고다', () => {
  const result = analyzeCase(
    makeCase({
      original: { durationMs: 10000, frameRate: 25 },
      proxy: { durationMs: 9960, frameRate: 25 },
      policy: { maxDurationDiffMs: 50, maxOffsetMs: 5, silencePaddingThresholdMs: 0.5 },
    }),
  );
  assert.equal(result.status, '경고');
  assert.equal(result.counts['경고'], 1);
  assert.equal(result.counts['오류'], 0);
  assert.ok(codesOf(result).includes('무음_패딩_필요'));
  assert.equal(result.metrics.paddingNeededSamples, 1920);
});

test('analyzeCase: 오류와 경고가 함께 있으면 오류가 우선한다', () => {
  const result = analyzeCase(
    makeCase({
      original: { durationMs: 10000, frameRate: 25 },
      proxy: { durationMs: 9900, frameRate: 25, startTimecode: '00:00:02:00' },
      policy: { maxDurationDiffMs: 150, maxOffsetMs: 5, silencePaddingThresholdMs: 0.5 },
    }),
  );
  assert.equal(result.status, '오류');
  assert.ok(result.counts['오류'] > 0);
  assert.ok(result.counts['경고'] > 0);
});

test('analyzeCase: 잘못된 입력은 예외 없이 오류 결과와 null 지표를 반환한다', () => {
  const result = analyzeCase(null);
  assert.equal(result.status, '오류');
  assert.equal(result.id, '알 수 없음');
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].code, '입력_누락');
  assert.equal(result.metrics.durationDiffMs, null);
  assert.equal(result.metrics.paddingNeededSamples, null);
});

test('analyzeCase: 빈 객체 입력은 입력_누락으로 처리한다', () => {
  const result = analyzeCase({});
  assert.equal(result.status, '오류');
  assert.equal(result.items[0].code, '입력_누락');
  assert.equal(result.counts['오류'], 1);
});

test('analyzeCase: 정책 오류가 있으면 오류로 처리한다', () => {
  const result = analyzeCase(makeCase({ policy: { maxOffsetMs: -5 } }));
  assert.equal(result.status, '오류');
  assert.equal(result.items[0].code, '정책_값_오류');
});

test('analyzeCase: 모든 항목의 사유 코드는 한국어 문자열이고 항목 구조가 일관된다', () => {
  const result = analyzeCase(makeCase());
  for (const item of result.items) {
    assert.equal(typeof item.check, 'string');
    assert.equal(typeof item.name, 'string');
    assert.ok(['통과', '경고', '오류'].includes(item.status));
    assert.match(item.code, /[가-힣]/);
    assert.equal(typeof item.message, 'string');
    assert.equal(typeof item.details, 'object');
  }
});

test('analyzeCase: 결과는 JSON 직렬화 가능하다', () => {
  const result = analyzeCase(makeCase({ proxy: { durationMs: 10010 } }));
  const roundTripped = JSON.parse(JSON.stringify(result));
  assert.deepEqual(roundTripped, result);
});

test('analyzeBatch: 케이스·항목 상태 집계와 전체 판정을 계산한다', () => {
  const batch = analyzeBatch([
    makeCase({ id: 'a' }),
    makeCase({
      id: 'b',
      original: { durationMs: 10000, frameRate: 25 },
      proxy: { durationMs: 9960, frameRate: 25 },
      policy: { maxDurationDiffMs: 50, maxOffsetMs: 5 },
    }),
    makeCase({ id: 'c', proxy: { durationMs: 10200 } }),
  ]);
  assert.equal(batch.overallStatus, '오류');
  assert.equal(batch.summary.totalCases, 3);
  assert.equal(batch.summary.caseStatusCounts['통과'], 1);
  assert.equal(batch.summary.caseStatusCounts['경고'], 1);
  assert.equal(batch.summary.caseStatusCounts['오류'], 1);
  assert.equal(batch.results[0].id, 'a');
  assert.equal(batch.results.length, 3);
});

test('analyzeBatch: 모든 케이스가 통과하면 전체 판정도 통과다', () => {
  const batch = analyzeBatch([makeCase({ id: 'a' }), makeCase({ id: 'b' })]);
  assert.equal(batch.overallStatus, '통과');
  assert.equal(batch.summary.caseStatusCounts['통과'], 2);
});

test('analyzeBatch: 배열이 아니면 TypeError를 던진다', () => {
  assert.throws(() => analyzeBatch(null), /배열/);
  assert.throws(() => analyzeBatch({}), /배열/);
});

test('renderMarkdownReport: 배열 입력으로 요약 표와 상세를 만든다', () => {
  const results = [analyzeCase(makeCase({ id: 'm-1', label: '정상' }))];
  const md = renderMarkdownReport(results);
  assert.match(md, /# 몬타컷 프록시 오디오 정합 검사 요약/);
  assert.match(md, /전체 판정: \*\*통과\*\*/);
  assert.match(md, /## 케이스 요약/);
  assert.match(md, /\| ID \| 라벨 \| 판정 \|/);
  assert.match(md, /\| m-1 \| 정상 \| 통과 \|/);
  assert.match(md, /## 케이스별 상세/);
  assert.match(md, /길이_차이_정상/);
});

test('renderMarkdownReport: 배치 결과와 오류 코드를 포함하고 파이프 문자를 이스케이프한다', () => {
  const batch = analyzeBatch([
    makeCase({ id: 'm-2', label: '라벨|파이프', proxy: { durationMs: 10200 } }),
  ]);
  const md = renderMarkdownReport(batch);
  assert.match(md, /전체 판정: \*\*오류\*\*/);
  assert.match(md, /길이_차이_초과/);
  assert.match(md, /라벨\\\|파이프/);
});

test('renderMarkdownReport: 잘못된 입력은 TypeError를 던진다', () => {
  assert.throws(() => renderMarkdownReport(null), /TypeError|배열|결과/);
  assert.throws(() => renderMarkdownReport({}), /배열|결과/);
});

test('analyzeCase: 항목별 상세 지표가 각 검사 결과와 일치한다', () => {
  const result = analyzeCase(
    makeCase({
      proxy: { durationMs: 10010 },
      policy: { maxDurationDiffMs: 20, maxOffsetMs: 5 },
    }),
  );
  const align = itemOf(result, 'frameAlignment');
  assert.equal(align.code, '프레임_경계_비정렬');
  assert.equal(result.metrics.frameAlignmentOffsetMs, align.details.alignmentOffsetMs);
  assert.equal(result.metrics.durationDiffMs, 10);
});

test('analyzeCase: options가 null이어도 예외 없이 기본 ID를 사용한다', () => {
  const result = analyzeCase(null, null);
  assert.equal(result.status, '오류');
  assert.equal(result.id, '알 수 없음');
  assert.equal(result.label, '알 수 없음');
});

test('analyzeBatch: 희소 배열의 빈 슬롯도 입력_누락 케이스로 분석한다', () => {
  const sparse = new Array(2);
  sparse[1] = makeCase({ id: 'second' });
  const batch = analyzeBatch(sparse);
  assert.equal(batch.summary.totalCases, 2);
  assert.equal(batch.results.length, 2);
  assert.equal(batch.results[0].status, '오류');
  assert.equal(batch.results[0].items[0].code, '입력_누락');
  assert.equal(batch.results[1].id, 'second');
  assert.equal(batch.summary.caseStatusCounts['통과'], 1);
  assert.equal(batch.summary.caseStatusCounts['오류'], 1);
});

test('analyzeBatch: options가 null이어도 idPrefix 없이 동작한다', () => {
  const batch = analyzeBatch([makeCase({ id: 'opt-null' })], null);
  assert.equal(batch.results[0].id, 'opt-null');
  assert.equal(batch.overallStatus, '통과');
});

test('analyzeBatch: 빈 배열은 통과 상태와 0 집계를 반환한다', () => {
  const batch = analyzeBatch([]);
  assert.equal(batch.overallStatus, '통과');
  assert.equal(batch.summary.totalCases, 0);
  assert.equal(batch.summary.caseStatusCounts['통과'], 0);
  assert.equal(batch.summary.itemStatusCounts['통과'], 0);
  const md = renderMarkdownReport(batch);
  assert.match(md, /전체 판정: \*\*통과\*\*/);
  assert.match(md, /케이스: 0건/);
});

test('analyzeBatch: idPrefix는 입력에 id가 없는 케이스에만 적용된다', () => {
  const batch = analyzeBatch([null, makeCase({ id: 'keep-me' })], { idPrefix: 'p' });
  assert.equal(batch.results[0].id, 'p-1');
  assert.equal(batch.results[1].id, 'keep-me');
});
