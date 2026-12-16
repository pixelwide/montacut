import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  toCsv,
  toMarkdownReport,
  toYouTubeChapters,
  validateTimeline,
} from './index.mjs';

function loadSample(fileName) {
  const url = new URL(`./samples/${fileName}`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}

test('샘플 파일 3건은 합성 메타데이터 구조를 갖춘다', () => {
  const files = ['normal.json', 'missing-zero-and-reversed.json', 'gap-and-duplicate.json'];
  for (const file of files) {
    const sample = loadSample(file);
    assert.equal(sample.synthetic, true);
    assert.equal(typeof sample.name, 'string');
    assert.equal(typeof sample.description, 'string');
    assert.ok(Array.isArray(sample.input.markers));
    assert.ok(sample.input.durationSec > 0);
  }
});

test('정상 샘플: 이슈 없음, 교정안 없음', () => {
  const sample = loadSample('normal.json');
  const report = validateTimeline(sample.input);
  assert.equal(report.ok, true);
  assert.equal(report.status, 'ok');
  assert.equal(report.issues.length, 0);
  assert.equal(report.plan.needsChanges, false);
  assert.equal(report.plan.proposedMarkers.length, 4);
});

test('00:00 누락 + 역순 샘플: 오류 1, 경고 1, 정렬·삽입 제안', () => {
  const sample = loadSample('missing-zero-and-reversed.json');
  const report = validateTimeline(sample.input);
  const errorCodes = report.issues.filter((i) => i.severity === 'error').map((i) => i.code);
  const warningCodes = report.issues.filter((i) => i.severity === 'warning').map((i) => i.code);
  assert.deepEqual(errorCodes, ['MISSING_ZERO_START']);
  assert.deepEqual(warningCodes, ['OUT_OF_ORDER']);
  assert.equal(report.summary.errorCount, 1);
  assert.equal(report.summary.warningCount, 1);
  assert.deepEqual(
    report.plan.actions.map((action) => action.type),
    ['sort', 'insertZero'],
  );
  assert.deepEqual(
    report.plan.proposedMarkers.map((marker) => marker.startSec),
    [0, 45, 120, 200],
  );
  assert.equal(report.plan.proposedMarkers[0].title, '인트로');
});

test('간격 위반 + 중복 샘플: 중복 오류 1, 간격 경고 2, 병합 제안 3', () => {
  const sample = loadSample('gap-and-duplicate.json');
  const report = validateTimeline(sample.input);
  const errorCodes = report.issues.filter((i) => i.severity === 'error').map((i) => i.code);
  const gapIssues = report.issues.filter((i) => i.code === 'GAP_TOO_SMALL');
  assert.deepEqual(errorCodes, ['DUPLICATE_TIME']);
  assert.equal(gapIssues.length, 2);
  assert.deepEqual(gapIssues.map((i) => i.gapSec), [5, 5]);
  const merges = report.plan.actions.filter((action) => action.type === 'merge');
  assert.equal(merges.length, 3);
  assert.deepEqual(
    merges.map((action) => action.reason),
    ['gap', 'duplicate', 'gap'],
  );
  assert.deepEqual(
    report.plan.proposedMarkers.map((marker) => marker.startSec),
    [0, 60, 125],
  );
  assert.deepEqual(
    report.plan.proposedMarkers.map((marker) => marker.title),
    ['인트로 / 짧은 훅', '첫 번째 본편 / 두 번째 본편', '사례 / 마무리'],
  );
});

test('간격 위반 + 중복 샘플의 제안 타임라인은 정책을 충족한다', () => {
  const sample = loadSample('gap-and-duplicate.json');
  const report = validateTimeline(sample.input);
  const proposed = report.plan.proposedMarkers;
  for (let i = 1; i < proposed.length; i += 1) {
    const gap = proposed[i].startSec - proposed[i - 1].startSec;
    assert.ok(gap >= sample.input.policy.minChapterGapSec);
  }
  assert.ok(proposed.length >= sample.input.policy.minChapterCount);
});

test('정상 샘플 내보내기: 유튜브·CSV·마크다운이 생성된다', () => {
  const sample = loadSample('normal.json');
  const report = validateTimeline(sample.input);
  const youtube = toYouTubeChapters(report.plan.proposedMarkers);
  const csv = toCsv(report.plan.proposedMarkers);
  const md = toMarkdownReport(report);
  assert.equal(youtube.split('\n').length, 4);
  assert.ok(youtube.startsWith('0:00 인트로\n0:42 메인 훅'));
  assert.ok(csv.startsWith('id,startSec,timestamp,title,color,kind\n'));
  assert.ok(csv.includes('ok-2,42.5,0:42,메인 훅,#4ECDC4,chapter'));
  assert.ok(md.includes('- 상태: **정상** (오류 0, 경고 0)'));
});

test('누락·역순 샘플 마크다운은 정렬과 00:00 삽입을 안내한다', () => {
  const sample = loadSample('missing-zero-and-reversed.json');
  const report = validateTimeline(sample.input);
  const md = toMarkdownReport(report);
  assert.ok(md.includes('MISSING_ZERO_START'));
  assert.ok(md.includes('OUT_OF_ORDER'));
  assert.ok(md.includes('**정렬**'));
  assert.ok(md.includes('**00:00 삽입**'));
});

test('간격·중복 샘플 마크다운은 병합 제안을 안내한다', () => {
  const sample = loadSample('gap-and-duplicate.json');
  const report = validateTimeline(sample.input);
  const md = toMarkdownReport(report);
  assert.ok(md.includes('DUPLICATE_TIME'));
  assert.ok(md.includes('GAP_TOO_SMALL'));
  assert.ok(md.includes('**병합 제안**'));
});
