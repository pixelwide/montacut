import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_POLICY,
  toCsv,
  toMarkdownReport,
  toYouTubeChapters,
  validateTimeline,
} from './index.mjs';

function marker(id, startSec, title = `챕터 ${id}`, extra = {}) {
  return {
    id,
    startSec,
    title,
    color: '#808080',
    kind: 'chapter',
    ...extra,
  };
}

test('toYouTubeChapters: 정렬 후 M:SS 형식으로 내보낸다', () => {
  const text = toYouTubeChapters([
    marker('c', 90, '정리'),
    marker('a', 0, '인트로'),
    marker('b', 30, '본론'),
  ]);
  assert.equal(text, '0:00 인트로\n0:30 본론\n1:30 정리');
});

test('toYouTubeChapters: 1시간 이상은 H:MM:SS 형식', () => {
  const text = toYouTubeChapters([
    marker('a', 0, '시작'),
    marker('b', 3600, '한 시간'),
    marker('c', 3661, '한 시간 1분 1초'),
  ]);
  assert.equal(text, '0:00 시작\n1:00:00 한 시간\n1:01:01 한 시간 1분 1초');
});

test('toYouTubeChapters: forceHours 옵션', () => {
  const text = toYouTubeChapters([marker('a', 30, '본론')], { forceHours: true });
  assert.equal(text, '0:00:30 본론');
});

test('toYouTubeChapters: 빈 제목은 챕터 N으로 대체하고 공백을 접는다', () => {
  const text = toYouTubeChapters([
    marker('a', 0, '   '),
    marker('b', 30, '  첫 줄\n둘째   줄  '),
  ]);
  assert.equal(text, '0:00 챕터 1\n0:30 첫 줄 둘째 줄');
});

test('toYouTubeChapters: 입력 배열과 마커를 변경하지 않는다', () => {
  const input = [marker('c', 90, '정리'), marker('a', 0, '인트로')];
  const snapshot = JSON.stringify(input);
  toYouTubeChapters(input);
  assert.equal(JSON.stringify(input), snapshot);
});

test('toYouTubeChapters: 잘못된 마커는 예외를 던진다', () => {
  assert.throws(() => toYouTubeChapters('nope'), TypeError);
  assert.throws(() => toYouTubeChapters([null]), TypeError);
  assert.throws(() => toYouTubeChapters([{ id: 'a', startSec: Number.NaN, title: 'x' }]), RangeError);
  assert.throws(() => toYouTubeChapters([{ id: 'a', startSec: -1, title: 'x' }]), RangeError);
});

test('toCsv: 헤더와 정렬된 행, 타임스탬프를 출력한다', () => {
  const csv = toCsv([
    marker('b', 30, '본론', { color: '#111111', kind: 'chapter' }),
    marker('a', 0, '인트로', { color: '#222222', kind: 'chapter' }),
  ]);
  const lines = csv.trimEnd().split('\n');
  assert.equal(lines[0], 'id,startSec,timestamp,title,color,kind');
  assert.equal(lines[1], 'a,0,0:00,인트로,#222222,chapter');
  assert.equal(lines[2], 'b,30,0:30,본론,#111111,chapter');
  assert.ok(csv.endsWith('\n'));
});

test('toCsv: 쉼표·따옴표·줄바꿈을 RFC 4180 스타일로 이스케이프한다', () => {
  const csv = toCsv([
    marker('m1', 0, '훅, "인용"\n다음 줄'),
  ]);
  assert.ok(csv.includes('"훅, ""인용""\n다음 줄"'));
});

test('toCsv: 선택 필드가 없으면 빈 칸으로 둔다', () => {
  const csv = toCsv([{ id: 'm1', startSec: 42.5, title: ' 제목 ' }]);
  const row = csv.trimEnd().split('\n')[1];
  assert.equal(row, 'm1,42.5,0:42,제목,,');
});

test('toCsv: 1시간 이상 타임스탬프와 빈 id 처리', () => {
  const csv = toCsv([{ startSec: 3600, title: '한 시간' }]);
  const row = csv.trimEnd().split('\n')[1];
  assert.equal(row, ',3600,1:00:00,한 시간,,');
});

test('toMarkdownReport: 오류·경고·교정안을 요약한다', () => {
  const report = validateTimeline({
    durationSec: 300,
    policy: { minChapterGapSec: 10, minChapterCount: 3, titleMaxLength: 80 },
    markers: [
      marker('b', 120, '본론'),
      marker('a', 45, '오프닝'),
      marker('c', 200, '정리'),
    ],
  });
  const md = toMarkdownReport(report);
  assert.ok(md.startsWith('# 몬타컷 타임라인 검사 요약'));
  assert.ok(md.includes('- 상태: **오류** (오류 1, 경고 1)'));
  assert.ok(md.includes('- 타임라인 길이: 300초 (5:00)'));
  assert.ok(md.includes('MISSING_ZERO_START'));
  assert.ok(md.includes('OUT_OF_ORDER'));
  assert.ok(md.includes('**정렬**'));
  assert.ok(md.includes('**00:00 삽입**'));
  assert.ok(md.includes('## 교정 후 제안 챕터'));
  assert.ok(md.includes('- 0:00 인트로'));
});

test('toMarkdownReport: 정상 리포트는 교정안 없음으로 표시한다', () => {
  const report = validateTimeline({
    durationSec: 240,
    markers: [
      marker('a', 0, '인트로'),
      marker('b', 30, '본론'),
      marker('c', 90, '정리'),
    ],
  });
  const md = toMarkdownReport(report);
  assert.ok(md.includes('- 상태: **정상** (오류 0, 경고 0)'));
  assert.ok(md.includes('교정안 없음'));
  assert.ok(md.includes('- 0:00 인트로'));
});

test('toMarkdownReport: includeProposed=false면 제안 챕터를 생략한다', () => {
  const report = validateTimeline({
    durationSec: 240,
    markers: [marker('a', 0, '인트로'), marker('b', 30, '본론'), marker('c', 90, '정리')],
  });
  const md = toMarkdownReport(report, { includeProposed: false });
  assert.ok(!md.includes('## 교정 후 제안 챕터'));
});

test('toMarkdownReport: 병합 제안과 제목 정규화를 표시한다', () => {
  const report = validateTimeline({
    durationSec: 180,
    markers: [
      marker('a', 0, '인트로'),
      marker('b', 5, '짧은 훅'),
      marker('c', 60, '본편'),
      marker('d', 60, '중복 본편'),
    ],
  });
  const md = toMarkdownReport(report);
  assert.ok(md.includes('**병합 제안**'));
  assert.ok(md.includes('중복 시각'));
  assert.ok(md.includes('최소 간격 미달'));
});

test('toMarkdownReport: 표 셀의 파이프와 줄바꿈을 이스케이프한다', () => {
  const fakeReport = {
    summary: {
      status: 'error',
      errorCount: 1,
      warningCount: 0,
      markerCount: 1,
      validMarkerCount: 0,
      chapterCount: 0,
    },
    input: { durationSec: 60, policy: DEFAULT_POLICY },
    issues: [
      {
        code: 'TEST',
        severity: 'error',
        message: '파이프 | 문자\n둘째 줄',
        markerId: 'm|1',
        index: 0,
      },
    ],
    plan: { needsChanges: false, actions: [], proposedMarkers: [] },
  };
  const md = toMarkdownReport(fakeReport);
  assert.ok(md.includes('파이프 \\| 문자 둘째 줄'));
  assert.ok(md.includes('m\\|1'));
});

test('toMarkdownReport: 잘못된 리포트는 TypeError', () => {
  assert.throws(() => toMarkdownReport(null), TypeError);
  assert.throws(() => toMarkdownReport({}), TypeError);
});

test('toMarkdownReport: 제목 옵션을 바꿀 수 있다', () => {
  const report = validateTimeline({
    durationSec: 240,
    markers: [marker('a', 0, '인트로'), marker('b', 30, '본론'), marker('c', 90, '정리')],
  });
  const md = toMarkdownReport(report, { title: '내 검사 요약' });
  assert.ok(md.startsWith('# 내 검사 요약'));
});
