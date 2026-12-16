import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_POLICY,
  ISSUE_SEVERITY,
  normalizePolicy,
  validateTimeline,
} from './index.mjs';

function marker(id, startSec, title = `챕터 ${id}`) {
  return {
    id,
    startSec,
    title,
    color: '#808080',
    kind: 'chapter',
  };
}

function validInput(overrides = {}) {
  return {
    durationSec: 240,
    policy: {
      minChapterGapSec: 10,
      minChapterCount: 3,
      titleMaxLength: 80,
    },
    markers: [
      marker('m1', 0, '인트로'),
      marker('m2', 30, '본론'),
      marker('m3', 90, '정리'),
    ],
    ...overrides,
  };
}

function codes(report) {
  return report.issues.map((issue) => issue.code);
}

function issuesByCode(report, code) {
  return report.issues.filter((issue) => issue.code === code);
}

test('정상 타임라인은 이슈가 없고 ok=true, status=ok', () => {
  const report = validateTimeline(validInput());
  assert.equal(report.ok, true);
  assert.equal(report.status, 'ok');
  assert.equal(report.issues.length, 0);
  assert.equal(report.summary.markerCount, 3);
  assert.equal(report.summary.validMarkerCount, 3);
  assert.equal(report.summary.chapterCount, 3);
  assert.equal(report.summary.errorCount, 0);
  assert.equal(report.summary.warningCount, 0);
  assert.equal(report.plan.needsChanges, false);
  assert.equal(report.plan.actions.length, 0);
  assert.equal(report.plan.proposedMarkers.length, 3);
});

test('00:00 누락은 MISSING_ZERO_START 오류이고 0초 삽입을 제안한다', () => {
  const report = validateTimeline(
    validInput({ markers: [marker('m1', 30), marker('m2', 60), marker('m3', 90)] }),
  );
  const issue = issuesByCode(report, 'MISSING_ZERO_START')[0];
  assert.ok(issue);
  assert.equal(issue.severity, 'error');
  assert.equal(report.ok, false);
  assert.equal(report.status, 'error');
  const action = report.plan.actions.find((item) => item.type === 'insertZero');
  assert.ok(action);
  assert.equal(action.marker.startSec, 0);
  assert.equal(action.marker.title, '인트로');
  assert.equal(report.plan.proposedMarkers[0].startSec, 0);
  assert.equal(report.plan.proposedMarkers.length, 4);
});

test('음수 시작 시각은 NEGATIVE_START 오류', () => {
  const report = validateTimeline(
    validInput({
      markers: [marker('m0', -1), marker('m1', 0), marker('m2', 30), marker('m3', 90)],
    }),
  );
  assert.deepEqual(codes(report), ['NEGATIVE_START']);
  assert.equal(issuesByCode(report, 'NEGATIVE_START')[0].severity, 'error');
});

test('타임라인 길이 초과는 BEYOND_DURATION 오류', () => {
  const report = validateTimeline(
    validInput({
      markers: [marker('m1', 0), marker('m2', 30), marker('m3', 90), marker('m4', 300)],
    }),
  );
  assert.ok(codes(report).includes('BEYOND_DURATION'));
  assert.equal(issuesByCode(report, 'BEYOND_DURATION')[0].severity, 'error');
  assert.equal(report.ok, false);
});

test('역순 입력은 OUT_OF_ORDER 경고이고 정렬을 제안한다', () => {
  const report = validateTimeline(
    validInput({
      markers: [marker('m1', 0), marker('m3', 90), marker('m2', 30), marker('m4', 180)],
    }),
  );
  assert.deepEqual(codes(report), ['OUT_OF_ORDER']);
  assert.equal(issuesByCode(report, 'OUT_OF_ORDER')[0].severity, 'warning');
  assert.equal(report.ok, true);
  assert.equal(report.status, 'warning');
  const action = report.plan.actions.find((item) => item.type === 'sort');
  assert.ok(action);
  assert.deepEqual(action.afterIds, ['m1', 'm2', 'm3', 'm4']);
});

test('중복 시각은 DUPLICATE_TIME 오류이고 병합을 제안한다', () => {
  const report = validateTimeline(
    validInput({
      markers: [marker('m1', 0), marker('m2', 30), marker('m3', 30), marker('m4', 90)],
    }),
  );
  assert.deepEqual(codes(report), ['DUPLICATE_TIME']);
  const issue = issuesByCode(report, 'DUPLICATE_TIME')[0];
  assert.equal(issue.severity, 'error');
  assert.deepEqual(issue.markerIds, ['m2', 'm3']);
  const merge = report.plan.actions.find((item) => item.type === 'merge');
  assert.ok(merge);
  assert.equal(merge.reason, 'duplicate');
  assert.equal(merge.keepId, 'm2');
  assert.equal(merge.mergeId, 'm3');
  assert.equal(report.plan.proposedMarkers.length, 3);
});

test('최소 간격 위반은 GAP_TOO_SMALL 경고이고 병합을 제안한다', () => {
  const report = validateTimeline(
    validInput({
      markers: [
        marker('m1', 0, '인트로'),
        marker('m2', 5, '본론'),
        marker('m3', 30, '핵심'),
        marker('m4', 90, '정리'),
      ],
    }),
  );
  assert.deepEqual(codes(report), ['GAP_TOO_SMALL']);
  const issue = issuesByCode(report, 'GAP_TOO_SMALL')[0];
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.gapSec, 5);
  assert.equal(issue.minGapSec, 10);
  const merge = report.plan.actions.find((item) => item.type === 'merge');
  assert.ok(merge);
  assert.equal(merge.reason, 'gap');
  assert.equal(merge.keepId, 'm1');
  assert.equal(merge.mergeId, 'm2');
  assert.equal(merge.gapSec, 5);
  assert.equal(merge.suggestedTitle, '인트로 / 본론');
});

test('간격이 정확히 최소 간격이면 통과한다', () => {
  const report = validateTimeline(
    validInput({
      markers: [marker('m1', 0), marker('m2', 10), marker('m3', 20), marker('m4', 30)],
    }),
  );
  assert.equal(report.issues.length, 0);
  assert.equal(report.status, 'ok');
});

test('빈 제목(공백만 포함)은 EMPTY_TITLE 오류', () => {
  const report = validateTimeline(
    validInput({
      markers: [marker('m1', 0, '   '), marker('m2', 30), marker('m3', 90)],
    }),
  );
  assert.deepEqual(codes(report), ['EMPTY_TITLE']);
  assert.equal(issuesByCode(report, 'EMPTY_TITLE')[0].severity, 'error');
  assert.equal(report.ok, false);
});

test('제목 과길이는 TITLE_TOO_LONG 경고이고 절단을 제안한다', () => {
  const report = validateTimeline(
    validInput({
      policy: { minChapterGapSec: 10, minChapterCount: 3, titleMaxLength: 5 },
      markers: [marker('m1', 0, '가나다라마바'), marker('m2', 30, '본론'), marker('m3', 90, '정리')],
    }),
  );
  assert.deepEqual(codes(report), ['TITLE_TOO_LONG']);
  const issue = issuesByCode(report, 'TITLE_TOO_LONG')[0];
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.length, 6);
  assert.equal(issue.limit, 5);
  const action = report.plan.actions.find((item) => item.type === 'normalizeTitle');
  assert.ok(action);
  assert.equal(action.reason, 'truncate');
  assert.equal(action.to, '가나다라마');
  assert.equal(report.plan.proposedMarkers[0].title, '가나다라마');
});

test('제목 길이가 정확히 최대 길이면 통과한다', () => {
  const report = validateTimeline(
    validInput({
      policy: { minChapterGapSec: 10, minChapterCount: 3, titleMaxLength: 5 },
      markers: [marker('m1', 0, '가나다라마'), marker('m2', 30, '본론'), marker('m3', 90, '정리')],
    }),
  );
  assert.equal(report.issues.length, 0);
});

test('제목 길이는 유니코드 코드 포인트로 센다', () => {
  const report = validateTimeline(
    validInput({
      policy: { minChapterGapSec: 10, minChapterCount: 3, titleMaxLength: 2 },
      markers: [marker('m1', 0, '😀😀😀'), marker('m2', 30, '본론'), marker('m3', 90, '정리')],
    }),
  );
  const issue = issuesByCode(report, 'TITLE_TOO_LONG')[0];
  assert.ok(issue);
  assert.equal(issue.length, 3);
});

test('챕터 수가 최소보다 적으면 TOO_FEW_CHAPTERS 오류', () => {
  const report = validateTimeline(
    validInput({ markers: [marker('m1', 0), marker('m2', 30)] }),
  );
  assert.deepEqual(codes(report), ['TOO_FEW_CHAPTERS']);
  const issue = issuesByCode(report, 'TOO_FEW_CHAPTERS')[0];
  assert.equal(issue.severity, 'error');
  assert.equal(issue.actual, 2);
  assert.equal(issue.required, 3);
});

test('중복 시각은 고유 챕터 수 계산에서 하나로 센다', () => {
  const report = validateTimeline(
    validInput({
      markers: [marker('m1', 0), marker('m2', 0), marker('m3', 30)],
    }),
  );
  assert.ok(codes(report).includes('DUPLICATE_TIME'));
  const tooFew = issuesByCode(report, 'TOO_FEW_CHAPTERS')[0];
  assert.ok(tooFew);
  assert.equal(tooFew.actual, 2);
  assert.equal(report.summary.chapterCount, 2);
});

test('시작 시각이 유한한 숫자가 아니면 INVALID_START 오류', () => {
  const report = validateTimeline(
    validInput({
      markers: [marker('bad', Number.NaN), marker('m1', 0), marker('m2', 30), marker('m3', 90)],
    }),
  );
  assert.deepEqual(codes(report), ['INVALID_START']);
  assert.equal(issuesByCode(report, 'INVALID_START')[0].markerId, 'bad');
});

test('마커가 객체가 아니면 INVALID_MARKER 오류', () => {
  const report = validateTimeline(
    validInput({
      markers: [null, marker('m1', 0), marker('m2', 30), marker('m3', 90)],
    }),
  );
  assert.deepEqual(codes(report), ['INVALID_MARKER']);
  assert.equal(issuesByCode(report, 'INVALID_MARKER')[0].index, 0);
});

test('policy 생략 시 기본 정책을 사용한다', () => {
  const input = validInput();
  delete input.policy;
  const report = validateTimeline(input);
  assert.deepEqual(report.input.policy, DEFAULT_POLICY);
  assert.equal(report.ok, true);
});

test('normalizePolicy는 부분 정책을 기본값과 병합한다', () => {
  const policy = normalizePolicy({ minChapterGapSec: 4 });
  assert.deepEqual(policy, {
    minChapterGapSec: 4,
    minChapterCount: 3,
    titleMaxLength: 80,
  });
});

test('잘못된 입력과 정책은 예외를 던진다', () => {
  assert.throws(() => validateTimeline(null), TypeError);
  assert.throws(() => validateTimeline({ markers: 'nope', durationSec: 10 }), TypeError);
  assert.throws(() => validateTimeline({ markers: [], durationSec: 0 }), RangeError);
  assert.throws(() => validateTimeline({ markers: [], durationSec: Number.NaN }), RangeError);
  assert.throws(() => normalizePolicy(null), TypeError);
  assert.throws(() => normalizePolicy({ minChapterGapSec: -1 }), RangeError);
  assert.throws(() => normalizePolicy({ minChapterCount: 1.5 }), RangeError);
  assert.throws(() => normalizePolicy({ titleMaxLength: 0 }), RangeError);
});

test('중복 판정은 TIME_EPSILON 이내를 허용한다', () => {
  const report = validateTimeline(
    validInput({
      markers: [marker('m1', 0), marker('m2', 30), marker('m3', 30.0000005), marker('m4', 90)],
    }),
  );
  assert.ok(codes(report).includes('DUPLICATE_TIME'));
  assert.equal(issuesByCode(report, 'GAP_TOO_SMALL').length, 0);
});

test('TIME_EPSILON보다 큰 차이는 중복이 아니라 간격 위반이다', () => {
  const report = validateTimeline(
    validInput({
      markers: [marker('m1', 0), marker('m2', 30), marker('m3', 30.001), marker('m4', 90)],
    }),
  );
  assert.equal(issuesByCode(report, 'DUPLICATE_TIME').length, 0);
  assert.equal(issuesByCode(report, 'GAP_TOO_SMALL').length, 1);
});

test('같은 시각 마커 정렬은 입력 순서를 유지한다(안정 정렬)', () => {
  const report = validateTimeline(
    validInput({
      markers: [marker('c', 30), marker('a', 0), marker('b', 30), marker('d', 90)],
    }),
  );
  const action = report.plan.actions.find((item) => item.type === 'sort');
  assert.deepEqual(action.beforeIds, ['c', 'a', 'b', 'd']);
  assert.deepEqual(action.afterIds, ['a', 'c', 'b', 'd']);
});

test('자동 00:00 마커 id는 기존 id와 겹치지 않는다', () => {
  const report = validateTimeline(
    validInput({
      markers: [marker('auto-zero', 30), marker('m2', 60), marker('m3', 90)],
    }),
  );
  const action = report.plan.actions.find((item) => item.type === 'insertZero');
  assert.equal(action.marker.id, 'auto-zero-2');
});

test('제목 앞뒤 공백은 normalizeTitle 제안으로 정리된다', () => {
  const report = validateTimeline(
    validInput({
      markers: [marker('m1', 0, '  인트로  '), marker('m2', 30), marker('m3', 90)],
    }),
  );
  assert.equal(report.issues.length, 0);
  const action = report.plan.actions.find((item) => item.type === 'normalizeTitle');
  assert.ok(action);
  assert.equal(action.reason, 'trim');
  assert.equal(action.from, '  인트로  ');
  assert.equal(action.to, '인트로');
  assert.equal(report.plan.needsChanges, true);
});

test('이슈 심각도 표가 모든 코드를 오류/경고로 분류한다', () => {
  const errorCodes = [
    'INVALID_MARKER',
    'INVALID_START',
    'NEGATIVE_START',
    'BEYOND_DURATION',
    'DUPLICATE_TIME',
    'EMPTY_TITLE',
    'MISSING_ZERO_START',
    'TOO_FEW_CHAPTERS',
  ];
  const warningCodes = ['OUT_OF_ORDER', 'TITLE_TOO_LONG', 'GAP_TOO_SMALL'];
  for (const code of errorCodes) {
    assert.equal(ISSUE_SEVERITY[code], 'error');
  }
  for (const code of warningCodes) {
    assert.equal(ISSUE_SEVERITY[code], 'warning');
  }
});

test('연속 병합 제안은 앞선 마커를 유지하고 제목을 합친다', () => {
  const report = validateTimeline(
    validInput({
      markers: [
        marker('m1', 0, '인트로'),
        marker('m2', 4, '훅'),
        marker('m3', 8, '소개'),
        marker('m4', 60, '본론'),
      ],
    }),
  );
  const merges = report.plan.actions.filter((item) => item.type === 'merge');
  assert.equal(merges.length, 2);
  assert.deepEqual(merges.map((item) => item.mergeId), ['m2', 'm3']);
  assert.equal(merges[1].suggestedTitle, '인트로 / 훅 / 소개');
  assert.deepEqual(
    report.plan.proposedMarkers.map((item) => item.startSec),
    [0, 60],
  );
});
