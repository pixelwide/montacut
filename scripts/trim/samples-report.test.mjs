import test from 'node:test';
import assert from 'node:assert/strict';

import { applyOperations, renderMarkdownReport } from './trim.mjs';
import { sampleCases } from './samples/cases.mjs';

function runSampleCases() {
  return sampleCases.map((sampleCase) => ({
    id: sampleCase.id,
    title: sampleCase.title,
    description: sampleCase.description,
    run: applyOperations(sampleCase.clips, sampleCase.operations, sampleCase.options),
  }));
}

const expectedOutcomes = {
  S01: { statuses: ['applied'], reasons: ['적용'], initial: 95, final: 105, gaps: [10, 10] },
  S02: { statuses: ['applied'], reasons: ['적용'], initial: 100, final: 90, gaps: [10, 10] },
  S03: { statuses: ['blocked'], reasons: ['소스범위초과'], initial: 60, final: 60, gaps: [10] },
  S04: { statuses: ['blocked'], reasons: ['최소길이위반'], initial: 40, final: 40, gaps: [8] },
  S05: { statuses: ['applied'], reasons: ['적용'], initial: 65, final: 75, gaps: [0, 10] },
  S06: { statuses: ['applied'], reasons: ['적용'], initial: 90, final: 90, gaps: [0, 15] },
  S07: { statuses: ['applied'], reasons: ['적용'], initial: 90, final: 90, gaps: [0, 15] },
  S08: { statuses: ['blocked'], reasons: ['최소길이위반'], initial: 42, final: 42, gaps: [0] },
  S09: { statuses: ['blocked'], reasons: ['소스범위초과'], initial: 50, final: 50, gaps: [0] },
  S10: { statuses: ['blocked'], reasons: ['소스범위초과'], initial: 50, final: 50, gaps: [0] },
  S11: { statuses: ['blocked'], reasons: ['인접클립없음'], initial: 50, final: 50, gaps: [10] },
  S12: { statuses: ['blocked'], reasons: ['인접클립없음'], initial: 40, final: 40, gaps: [0] },
  S13: { statuses: ['applied'], reasons: ['적용'], initial: 40, final: 40, gaps: [0] },
  S14: { statuses: ['applied'], reasons: ['적용'], initial: 40, final: 40, gaps: [0] },
  S15: { statuses: ['blocked'], reasons: ['소스범위초과'], initial: 40, final: 40, gaps: [0] },
  S16: { statuses: ['blocked'], reasons: ['소스범위초과'], initial: 40, final: 40, gaps: [0] },
  S17: { statuses: ['blocked'], reasons: ['클립없음'], initial: 20, final: 20, gaps: [] },
  S18: { statuses: ['blocked', 'blocked'], reasons: ['알수없는연산', '델타오류'], initial: 20, final: 20, gaps: [] },
  S19: { statuses: ['applied', 'applied', 'applied', 'blocked', 'applied'], reasons: ['적용', '적용', '적용', '최소길이위반', '적용'], initial: 80, final: 90, gaps: [0, 10] },
  S20: { statuses: ['applied'], reasons: ['변경없음'], initial: 40, final: 40, gaps: [0] },
};

test('합성 샘플은 최소 12건이다', () => {
  assert.ok(sampleCases.length >= 12, `샘플 수: ${sampleCases.length}`);
  assert.equal(new Set(sampleCases.map((item) => item.id)).size, sampleCases.length);
});

for (const sampleCase of sampleCases) {
  test(`샘플 ${sampleCase.id} 결과가 기대와 일치한다 — ${sampleCase.title}`, () => {
    const expected = expectedOutcomes[sampleCase.id];
    assert.ok(expected, `기대값 정의 없음: ${sampleCase.id}`);

    const run = applyOperations(sampleCase.clips, sampleCase.operations, sampleCase.options);
    assert.deepEqual(run.results.map((result) => result.status), expected.statuses);
    assert.deepEqual(run.results.map((result) => result.reasonCode), expected.reasons);
    assert.equal(run.initial.totalLength, expected.initial);
    assert.equal(run.final.totalLength, expected.final);
    assert.deepEqual(run.final.gapFrames, expected.gaps);
    assert.equal(run.summary.invariantOk, true);
    for (const result of run.results) {
      assert.equal(result.invariant.ok, true);
      assert.ok(result.reason.length > 0);
    }
  });
}

test('전체 샘플의 연산 수와 적용·차단 합계가 일치한다', () => {
  const caseRuns = runSampleCases();
  const totalOperations = caseRuns.reduce((sum, item) => sum + item.run.results.length, 0);
  const applied = caseRuns.reduce(
    (sum, item) => sum + item.run.results.filter((result) => result.applied).length,
    0,
  );
  assert.equal(caseRuns.length, 20);
  assert.equal(totalOperations, 25);
  assert.equal(applied, 12);
  assert.equal(totalOperations - applied, 13);
  assert.equal(caseRuns.every((item) => item.run.summary.invariantOk), true);
});

test('차단된 연산은 전후 타임라인 요약이 동일하다', () => {
  const caseRuns = runSampleCases();
  for (const item of caseRuns) {
    for (const result of item.run.results) {
      if (!result.applied) {
        assert.deepEqual(result.before, result.after);
        assert.deepEqual(result.timeline, result.before.clips.map((clip) => ({
          id: clip.id,
          start: clip.start,
          duration: clip.duration,
          sourceStart: clip.sourceStart,
          sourceDuration: clip.sourceDuration,
        })));
      }
    }
  }
});

test('모든 샘플 연산 결과에 한국어 사유 코드와 사유가 있다', () => {
  const caseRuns = runSampleCases();
  for (const item of caseRuns) {
    for (const result of item.run.results) {
      assert.equal(typeof result.reasonCode, 'string');
      assert.match(result.reasonCode, /[가-힣]/);
      assert.equal(typeof result.reason, 'string');
      assert.match(result.reason, /[가-힣]/);
    }
  }
});

test('renderMarkdownReport는 전체 요약과 케이스별 연산 결과를 렌더링한다', () => {
  const markdown = renderMarkdownReport(runSampleCases());
  assert.match(markdown, /^# 몬타컷 리플·롤·슬립 트림 연산 정합 검사 보고서/m);
  assert.match(markdown, /- 합성 케이스: 20건/);
  assert.match(markdown, /- 전체 연산: 25건 \(적용 12건 \/ 차단 13건\)/);
  assert.match(markdown, /- 전체 불변식: 통과/);
  for (const sampleCase of sampleCases) {
    assert.ok(markdown.includes(`## ${sampleCase.id}. ${sampleCase.title}`), sampleCase.id);
  }
});

test('renderMarkdownReport는 연산별 적용·차단, 사유, 전후 타임라인을 포함한다', () => {
  const markdown = renderMarkdownReport(runSampleCases());
  assert.ok(markdown.includes('결과: **적용** (`적용`)'));
  assert.ok(markdown.includes('결과: **차단** (`소스범위초과`)'));
  assert.ok(markdown.includes('결과: **차단** (`최소길이위반`)'));
  assert.ok(markdown.includes('결과: **차단** (`인접클립없음`)'));
  assert.ok(markdown.includes('결과: **적용** (`변경없음`)'));
  assert.ok(markdown.includes('#### 전 타임라인 요약'));
  assert.ok(markdown.includes('#### 후 타임라인 요약'));
  assert.ok(markdown.includes('| 클립 | 시작 | 끝 | 길이 | 소스 시작 | 소스 끝 | 소스 길이 |'));
  assert.ok(markdown.includes('- 총 길이: 95 → 105프레임 (변화 +10, 기대 +10)'));
  assert.ok(markdown.includes('- 빈틈: [10, 10] → [10, 10] (보존)'));
  assert.ok(markdown.includes('불변식: 통과 (겹침 없음: 통과, 빈틈 보존: 통과, 총 길이 변화 일치: 통과, 소스 범위 유효: 통과, 최소 길이 충족: 통과, 클립 수 보존: 통과)'));
});

test('renderMarkdownReport는 단일 실행 결과도 렌더링한다', () => {
  const run = applyOperations(
    [{ id: 'A', start: 0, duration: 20, sourceStart: 10, sourceDuration: 80 }],
    [{ type: 'slip', clipId: 'A', delta: 5 }],
  );
  const markdown = renderMarkdownReport(run, { title: '단일 실행 검사' });
  assert.match(markdown, /## RUN\. 단일 실행 검사/);
  assert.ok(markdown.includes('결과: **적용** (`적용`)'));
  assert.ok(markdown.includes('소스 시작을 10→15프레임으로 이동'));
});

test('renderMarkdownReport는 같은 입력에 대해 결정적이다', () => {
  const first = renderMarkdownReport(runSampleCases());
  const second = renderMarkdownReport(runSampleCases());
  assert.equal(first, second);
});

test('리포트에는 겹침 없음과 소스 범위 유효 불변식 결과가 표시된다', () => {
  const markdown = renderMarkdownReport(runSampleCases());
  assert.ok(markdown.includes('겹침 없음: 통과'));
  assert.ok(markdown.includes('소스 범위 유효: 통과'));
  assert.ok(markdown.includes('최소 길이 충족: 통과'));
});
