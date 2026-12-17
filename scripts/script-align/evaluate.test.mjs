import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from './index.mjs';
import { baseInput, loadSample, makeClip, makeSentence } from './helpers.mjs';

test('analyze: 정상 샘플은 pass 이고 커버리지 100%', () => {
  const report = analyze(loadSample('normal.json'));
  assert.equal(report.status, 'pass');
  assert.equal(report.summary.status, 'pass');
  assert.equal(report.summary.sentenceCount, 3);
  assert.equal(report.summary.coveredSentenceCount, 3);
  assert.equal(report.summary.uncoveredSentenceCount, 0);
  assert.equal(report.summary.errorCount, 0);
  assert.equal(report.summary.warningCount, 0);
  assert.equal(report.summary.coverageRatio, 1);
  assert.equal(report.summary.averageTagScore, 1);
  assert.equal(report.meta.assignmentMode, 'auto');
});

test('analyze: 길이 부족 샘플은 LENGTH_SHORTAGE 오류', () => {
  const report = analyze(loadSample('shortage.json'));
  assert.equal(report.status, 'error');
  const s1 = report.sentences[0];
  assert.equal(s1.status, 'error');
  assert.ok(s1.reasons.some((r) => r.code === 'LENGTH_SHORTAGE'));
  assert.equal(s1.coverageRatio, 0.8);
  assert.equal(s1.durationDiffSec, -1);
  assert.equal(s1.assignedDurationSec, 4);
});

test('analyze: 길이 초과 샘플은 LENGTH_EXCESS 오류', () => {
  const report = analyze(loadSample('excess.json'));
  assert.equal(report.status, 'error');
  const s1 = report.sentences[0];
  assert.ok(s1.reasons.some((r) => r.code === 'LENGTH_EXCESS'));
  assert.equal(s1.coverageRatio, 1.375);
  assert.equal(s1.durationDiffSec, 1.5);
});

test('analyze: 미커버 샘플은 UNCOVERED_SENTENCE 오류', () => {
  const report = analyze(loadSample('uncovered.json'));
  assert.equal(report.status, 'error');
  assert.equal(report.summary.uncoveredSentenceCount, 1);
  const s2 = report.sentences.find((s) => s.sentenceId === 's2');
  assert.equal(s2.status, 'error');
  assert.deepEqual(s2.clipIds, []);
  assert.ok(s2.reasons.some((r) => r.code === 'UNCOVERED_SENTENCE'));
});

test('analyze: 서로 다른 문장에 같은 클립을 배정하면 양쪽 모두 중복 오류', () => {
  const report = analyze(loadSample('duplicate-assignment.json'));
  assert.equal(report.status, 'error');
  for (const sentence of report.sentences) {
    assert.ok(sentence.reasons.some((r) => r.code === 'DUPLICATE_CLIP_ASSIGNMENT'));
  }
  const dup = report.reasonSummary.find((r) => r.code === 'DUPLICATE_CLIP_ASSIGNMENT');
  assert.equal(dup.count, 2);
  assert.equal(dup.reason, '클립 중복 배정');
});

test('analyze: 같은 문장 안에서 같은 클립을 두 번 배정해도 중복 오류', () => {
  const report = analyze(
    baseInput({
      sentences: [makeSentence('s1', 8, ['a'])],
      clips: [makeClip('c1', 4, ['a'])],
      plan: [{ sentenceId: 's1', clipIds: ['c1', 'c1'] }],
    }),
  );
  assert.equal(report.status, 'error');
  const s1 = report.sentences[0];
  assert.equal(s1.clipCount, 2);
  assert.equal(s1.assignedDurationSec, 8);
  assert.ok(s1.reasons.some((r) => r.code === 'DUPLICATE_CLIP_ASSIGNMENT'));
  assert.ok(!s1.reasons.some((r) => r.code === 'LENGTH_SHORTAGE'));
});

test('analyze: 태그 불일치 샘플은 TAG_MISMATCH 오류', () => {
  const report = analyze(loadSample('tag-mismatch.json'));
  assert.equal(report.status, 'error');
  const s1 = report.sentences[0];
  assert.equal(s1.tagScore, 0.5);
  assert.deepEqual(s1.tagMatched, ['product']);
  assert.deepEqual(s1.tagMissing, ['closeup']);
  assert.ok(s1.reasons.some((r) => r.code === 'TAG_MISMATCH'));
});

test('analyze: 여러 클립의 태그 합집합이 최소 점수를 넘기면 통과', () => {
  const report = analyze(
    baseInput({
      sentences: [makeSentence('s1', 4, ['a', 'b'])],
      clips: [makeClip('c1', 2, ['a']), makeClip('c2', 2, ['b'])],
      policy: {
        minClipsPerSentence: 1,
        maxClipsPerSentence: 2,
        lengthToleranceRatio: 0.1,
        minTagScore: 1,
        preferLocked: true,
      },
    }),
  );
  assert.equal(report.status, 'pass');
  assert.equal(report.sentences[0].tagScore, 1);
  assert.deepEqual(report.sentences[0].tagMatched, ['a', 'b']);
});

test('analyze: 허용 오차 근접 샘플은 warning 상태', () => {
  const report = analyze(loadSample('warning-boundary.json'));
  assert.equal(report.status, 'warning');
  const s1 = report.sentences[0];
  assert.equal(s1.status, 'warning');
  const issue = s1.reasons.find((r) => r.code === 'TOLERANCE_BOUNDARY');
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.reason, '허용 오차 근접');
});

test('analyze: 계획에서 잠금 클립이 빠지면 preferLocked=true 일 때 오류', () => {
  const report = analyze(
    baseInput({
      sentences: [makeSentence('s1', 4, ['a'])],
      clips: [
        makeClip('c1', 4, ['a'], { locked: true }),
        makeClip('c2', 4, ['a']),
      ],
      plan: [{ sentenceId: 's1', clipIds: ['c2'] }],
    }),
  );
  assert.equal(report.status, 'error');
  const issue = report.issues.find((i) => i.code === 'LOCKED_CLIP_NOT_PRESERVED');
  assert.equal(issue.severity, 'error');
  assert.equal(issue.clipId, 'c1');
});

test('analyze: preferLocked=false 이면 잠금 클립 미배정은 경고', () => {
  const report = analyze(
    baseInput({
      sentences: [makeSentence('s1', 4, ['a'])],
      clips: [
        makeClip('c1', 4, ['a'], { locked: true }),
        makeClip('c2', 4, ['a']),
      ],
      plan: [{ sentenceId: 's1', clipIds: ['c2'] }],
      policy: {
        minClipsPerSentence: 1,
        maxClipsPerSentence: 2,
        lengthToleranceRatio: 0.1,
        minTagScore: 0.5,
        preferLocked: false,
      },
    }),
  );
  assert.equal(report.status, 'warning');
  const issue = report.issues.find((i) => i.code === 'LOCKED_CLIP_NOT_PRESERVED');
  assert.equal(issue.severity, 'warning');
});

test('analyze: 계획에 존재하지 않는 클립 id 가 있으면 INPUT_UNKNOWN_ID', () => {
  const report = analyze(
    baseInput({
      plan: [{ sentenceId: 's1', clipIds: ['c1', 'ghost'] }],
    }),
  );
  assert.equal(report.status, 'error');
  const s1 = report.sentences[0];
  const issue = s1.reasons.find((r) => r.code === 'INPUT_UNKNOWN_ID');
  assert.equal(issue.clipId, 'ghost');
  assert.equal(issue.reason, '존재하지 않는 id');
});

test('analyze: 계획에 존재하지 않는 문장 id 가 있으면 INPUT_UNKNOWN_ID', () => {
  const report = analyze(
    baseInput({
      plan: [
        { sentenceId: 'ghost', clipIds: ['c1'] },
        { sentenceId: 's1', clipIds: ['c1'] },
      ],
    }),
  );
  assert.equal(report.status, 'error');
  const issue = report.issues.find(
    (i) => i.code === 'INPUT_UNKNOWN_ID' && i.sentenceId === 'ghost',
  );
  assert.ok(issue);
});

test('analyze: 최소 클립 수 미달은 TOO_FEW_CLIPS 오류', () => {
  const report = analyze(
    baseInput({
      plan: [{ sentenceId: 's1', clipIds: ['c1'] }],
      policy: {
        minClipsPerSentence: 2,
        maxClipsPerSentence: 3,
        lengthToleranceRatio: 0.1,
        minTagScore: 0.5,
        preferLocked: true,
      },
    }),
  );
  assert.ok(report.sentences[0].reasons.some((r) => r.code === 'TOO_FEW_CLIPS'));
});

test('analyze: 최대 클립 수 초과는 TOO_MANY_CLIPS 오류', () => {
  const report = analyze(
    baseInput({
      sentences: [makeSentence('s1', 4, ['a'])],
      clips: [makeClip('c1', 2, ['a']), makeClip('c2', 2, ['a'])],
      plan: [{ sentenceId: 's1', clipIds: ['c1', 'c2'] }],
      policy: {
        minClipsPerSentence: 1,
        maxClipsPerSentence: 1,
        lengthToleranceRatio: 0.1,
        minTagScore: 0.5,
        preferLocked: true,
      },
    }),
  );
  assert.ok(report.sentences[0].reasons.some((r) => r.code === 'TOO_MANY_CLIPS'));
});

test('analyze: 계획에 문장이 없으면 미커버로 처리한다', () => {
  const report = analyze(
    baseInput({
      plan: [],
    }),
  );
  assert.equal(report.status, 'error');
  assert.ok(report.sentences[0].reasons.some((r) => r.code === 'UNCOVERED_SENTENCE'));
});

test('analyze: 자동 모드에서 후보 클립이 없으면 미커버 오류', () => {
  const report = analyze(
    baseInput({
      clips: [],
    }),
  );
  assert.equal(report.status, 'error');
  assert.ok(report.sentences[0].reasons.some((r) => r.code === 'UNCOVERED_SENTENCE'));
});

test('analyze: 커버리지 비율과 길이 차이 필드를 반올림해 기록한다', () => {
  const report = analyze(
    baseInput({
      sentences: [makeSentence('s1', 3, ['a'])],
      clips: [makeClip('c1', 4, ['a'])],
      plan: [{ sentenceId: 's1', clipIds: ['c1'] }],
    }),
  );
  const s1 = report.sentences[0];
  assert.equal(s1.coverageRatio, 1.333333);
  assert.equal(s1.durationDiffSec, 1);
  assert.equal(s1.durationDiffRatio, 0.333333);
  assert.equal(s1.assignedDurationSec, 4);
});

test('analyze: 허용 오차 0 이면 정확히 일치할 때만 통과', () => {
  const strictPolicy = {
    minClipsPerSentence: 1,
    maxClipsPerSentence: 2,
    lengthToleranceRatio: 0,
    minTagScore: 0.5,
    preferLocked: true,
  };
  const passReport = analyze(
    baseInput({
      sentences: [makeSentence('s1', 4, ['a'])],
      clips: [makeClip('c1', 4, ['a'])],
      plan: [{ sentenceId: 's1', clipIds: ['c1'] }],
      policy: strictPolicy,
    }),
  );
  assert.equal(passReport.status, 'pass');
  const excessReport = analyze(
    baseInput({
      sentences: [makeSentence('s1', 4, ['a'])],
      clips: [makeClip('c1', 4.1, ['a'])],
      plan: [{ sentenceId: 's1', clipIds: ['c1'] }],
      policy: strictPolicy,
    }),
  );
  assert.ok(excessReport.sentences[0].reasons.some((r) => r.code === 'LENGTH_EXCESS'));
});

test('analyze: 문장이 없으면 빈 요약으로 pass', () => {
  const report = analyze({ sentences: [], clips: [] });
  assert.equal(report.status, 'pass');
  assert.equal(report.summary.sentenceCount, 0);
  assert.equal(report.summary.coverageRatio, 0);
  assert.deepEqual(report.sentences, []);
});

test('analyze: 반복 실행과 입력 배열 재정렬에도 결과가 동일하다', () => {
  const input = loadSample('normal.json');
  const first = analyze(input);
  const second = analyze(input);
  assert.deepEqual(second, first);
  const reordered = analyze({
    ...input,
    sentences: [...input.sentences].reverse(),
    clips: [...input.clips].reverse(),
  });
  assert.deepEqual(reordered, first);
});

test('analyze: 문장은 시작 시각 오름차순, 같으면 id 오름차순으로 정렬된다', () => {
  const report = analyze(
    baseInput({
      sentences: [
        makeSentence('s-b', 4, ['a'], { startSec: 0 }),
        makeSentence('s-a', 4, ['a'], { startSec: 0 }),
        makeSentence('s-c', 4, ['a'], { startSec: 4 }),
      ],
      clips: [
        makeClip('c1', 4, ['a']),
        makeClip('c2', 4, ['a'], { quality: 0.7 }),
        makeClip('c3', 4, ['a'], { quality: 0.6 }),
      ],
    }),
  );
  assert.deepEqual(
    report.sentences.map((s) => s.sentenceId),
    ['s-a', 's-b', 's-c'],
  );
});

test('analyze: 입력 오류는 분석을 중단하지 않고 오류 보고서로 반환한다', () => {
  const report = analyze(loadSample('input-errors.json'));
  assert.equal(report.status, 'error');
  const codes = new Set(report.issues.map((i) => i.code));
  assert.ok(codes.has('INPUT_ZERO_LENGTH'));
  assert.ok(codes.has('INPUT_DUPLICATE_ID'));
  assert.ok(codes.has('INPUT_UNKNOWN_ID'));
});
