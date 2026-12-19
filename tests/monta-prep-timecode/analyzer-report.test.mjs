import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AnalyzerInputError,
  analyzeTimeline,
  renderMarkdown,
  statusLabel,
} from '../../src/modules/monta-prep-timecode/scripts/edl/timecode-index.mjs';

function clip(overrides = {}) {
  return {
    id: 'A',
    label: '테스트 클립',
    sourceFps: 25,
    dropFrame: false,
    startTimecode: '00:00:00:00',
    lengthFrames: 25,
    ...overrides,
  };
}

function input(overrides = {}) {
  return {
    name: '테스트 타임라인',
    description: '합성 테스트 입력',
    timeline: { fps: 25, dropFrame: false, startTimecode: '00:00:00:00' },
    policy: {},
    clips: [clip()],
    ...overrides,
  };
}

test('동일 fps 정상 입력은 클립/전체 모두 pass이고 순차 배치된다', () => {
  const report = analyzeTimeline(
    input({
      clips: [
        clip({ id: 'A', lengthFrames: 50 }),
        clip({ id: 'B', lengthFrames: 25, startTimecode: '00:00:02:00' }),
      ],
    }),
  );
  assert.equal(report.summary.overallStatus, 'pass');
  assert.equal(report.summary.totalClips, 2);
  assert.equal(report.summary.pass, 2);
  assert.equal(report.summary.warning, 0);
  assert.equal(report.summary.error, 0);
  assert.equal(report.clips[0].timelinePlacement.startFrame, 0);
  assert.equal(report.clips[0].timelinePlacement.endFrame, 50);
  assert.equal(report.clips[1].timelinePlacement.startFrame, 50);
  assert.equal(report.clips[1].timelinePlacement.endFrame, 75);
  assert.equal(report.clips[0].recommendedPlan.action, 'accept');
});

test('23.976→29.97 DF 변환은 중복 60개 경고와 review 계획을 만든다', () => {
  const report = analyzeTimeline(
    input({
      timeline: { fps: 29.97, dropFrame: true, startTimecode: '00:00:00;00' },
      clips: [
        clip({
          id: 'A',
          sourceFps: 23.976,
          startTimecode: '01:00:00:00',
          lengthFrames: 240,
        }),
      ],
    }),
  );
  const c = report.clips[0];
  assert.equal(c.status, 'warning');
  assert.equal(c.mapping.mode, 'duplicate');
  assert.equal(c.mapping.duplicates.count, 60);
  assert.equal(c.mapping.drops.count, 0);
  assert.equal(c.audio.endSampleMismatch, 0);
  assert.equal(c.recommendedPlan.action, 'review');
  assert.equal(c.timelinePlacement.startTimecode, '00:00:00;00');
  assert.equal(c.timelinePlacement.endTimecode, '00:00:10;00');
  assert.equal(report.summary.totalDuplicates, 60);
});

test('드롭프레임에서 존재하지 않는 번호는 timecode 오류로 판정된다', () => {
  const report = analyzeTimeline(
    input({
      timeline: { fps: 29.97, dropFrame: true, startTimecode: '00:00:00;00' },
      clips: [
        clip({
          id: 'BAD',
          sourceFps: 29.97,
          dropFrame: true,
          startTimecode: '00:01:00;00',
          lengthFrames: 30,
        }),
      ],
    }),
  );
  const c = report.clips[0];
  assert.equal(c.status, 'error');
  assert.equal(c.timecode.valid, false);
  assert.equal(c.timecode.errors[0].code, 'DROPPED_FRAME_NUMBER');
  assert.equal(c.recommendedPlan.action, 'fix');
  assert.ok(c.recommendedPlan.notes.some((note) => note.includes('타임코드 오류')));
  assert.equal(report.summary.overallStatus, 'error');
});

test('중복/누락 불허 정책은 경고 대신 오류로 판정한다', () => {
  const report = analyzeTimeline(
    input({
      policy: { allowDuplicates: false, allowDrops: false, toleranceFrames: 1 },
      clips: [
        clip({ id: 'DUP', sourceFps: 24, lengthFrames: 240 }),
        clip({ id: 'DROP', sourceFps: 30, lengthFrames: 30 }),
      ],
    }),
  );
  const [dup, drop] = report.clips;
  assert.equal(dup.mapping.duplicates.count, 10);
  assert.equal(dup.status, 'error');
  assert.equal(drop.mapping.drops.count, 5);
  assert.equal(drop.status, 'error');
  assert.ok(dup.checks.some((c) => c.id === 'mapping.duplicates' && c.status === 'error'));
  assert.ok(drop.checks.some((c) => c.id === 'mapping.drops' && c.status === 'error'));
});

test('허용 오차를 넘는 정렬 오차는 drift 오류가 된다', () => {
  const report = analyzeTimeline(
    input({
      timeline: { fps: 29.97, dropFrame: true, startTimecode: '00:00:00;00' },
      policy: { toleranceFrames: 0.25 },
      clips: [
        clip({ id: 'A', sourceFps: 23.976, startTimecode: '01:00:00:00', lengthFrames: 240 }),
      ],
    }),
  );
  const check = report.clips[0].checks.find((c) => c.id === 'drift');
  assert.equal(check.status, 'error');
  assert.equal(check.details.exceeded, true);
  assert.equal(report.clips[0].status, 'error');
});

test('오디오 샘플 어긋남은 정책 허용치에 따라 경고 또는 오류가 된다', () => {
  const base = {
    timeline: { fps: 25, dropFrame: false, startTimecode: '00:00:00:00' },
    clips: [clip({ id: 'A', sourceFps: 29.97, startTimecode: '00:00:00:00', lengthFrames: 300 })],
  };
  const warningReport = analyzeTimeline(input(base));
  const warnCheck = warningReport.clips[0].checks.find((c) => c.id === 'audio.boundary');
  assert.equal(warnCheck.status, 'warning');
  assert.equal(warnCheck.details.endSampleMismatch, 480);
  assert.equal(warningReport.clips[0].status, 'warning');

  const errorReport = analyzeTimeline(
    input({ ...base, policy: { audioToleranceSamples: 0, toleranceFrames: 5 } }),
  );
  const errCheck = errorReport.clips[0].checks.find((c) => c.id === 'audio.boundary');
  assert.equal(errCheck.status, 'error');
  assert.equal(errorReport.clips[0].status, 'error');
});

test('명시적 timelineStartTimecode가 배치 시작 프레임을 덮어쓴다', () => {
  const report = analyzeTimeline(
    input({
      clips: [
        clip({ id: 'A', lengthFrames: 25, timelineStartTimecode: '00:00:10:00' }),
        clip({ id: 'B', lengthFrames: 25 }),
      ],
    }),
  );
  assert.equal(report.clips[0].timelinePlacement.explicitStart, true);
  assert.equal(report.clips[0].timelinePlacement.startFrame, 250);
  assert.equal(report.clips[0].timelinePlacement.endFrame, 275);
  assert.equal(report.clips[1].timelinePlacement.startFrame, 275);
  assert.equal(report.clips[0].status, 'pass');
});

test('무효한 timelineStartTimecode는 placement 오류로 기록되고 커서를 유지한다', () => {
  const report = analyzeTimeline(
    input({
      clips: [
        clip({ id: 'A', lengthFrames: 25, timelineStartTimecode: '00:00:10;00' }),
        clip({ id: 'B', lengthFrames: 25 }),
      ],
    }),
  );
  assert.equal(report.clips[0].timelinePlacement.startFrame, 0);
  assert.equal(report.clips[0].timelinePlacement.errors[0].code, 'SEPARATOR_MISMATCH');
  assert.ok(
    report.clips[0].checks.some((c) => c.id === 'timelinePlacement' && c.status === 'error'),
  );
  assert.equal(report.clips[0].status, 'error');
  assert.equal(report.clips[1].timelinePlacement.startFrame, 25);
});

test('지원하지 않는 클립 DF 설정과 잘못된 DF 타입을 구분해 검출한다', () => {
  const report = analyzeTimeline(
    input({
      clips: [clip({ id: 'A', dropFrame: true, startTimecode: '00:00:01;00' })],
    }),
  );
  assert.equal(report.clips[0].timecode.valid, false);
  assert.ok(report.clips[0].timecode.errors.some((e) => e.code === 'DROP_FRAME_UNSUPPORTED'));
  assert.equal(report.clips[0].status, 'error');

  assert.throws(
    () => analyzeTimeline(input({ clips: [clip({ dropFrame: 'yes' })] })),
    (error) => error instanceof AnalyzerInputError && error.code === 'INVALID_DROPFRAME',
  );
});

test('클립 id/label 기본값과 타임라인 원시 fps 입력을 지원한다', () => {
  const report = analyzeTimeline({
    timeline: 25,
    clips: [{ sourceFps: '25', startTimecode: '00:00:00:00', lengthFrames: 25 }],
  });
  assert.equal(report.name, 'untitled-timeline');
  assert.equal(report.description, '');
  assert.equal(report.timeline.dropFrame, false);
  assert.equal(report.timeline.startTimecode, '00:00:00:00');
  assert.equal(report.clips[0].id, 'clip-1');
  assert.equal(report.clips[0].label, 'clip-1');
  assert.equal(report.clips[0].status, 'pass');
});

test('분석기 입력 검증 오류를 코드별로 던진다', () => {
  assert.throws(
    () => analyzeTimeline(null),
    (error) => error instanceof AnalyzerInputError && error.code === 'INVALID_INPUT',
  );
  assert.throws(
    () => analyzeTimeline({ clips: [clip()] }),
    (error) => error.code === 'MISSING_TIMELINE',
  );
  assert.throws(
    () => analyzeTimeline({ timeline: {}, clips: [clip()] }),
    (error) => error.code === 'MISSING_TIMELINE_FPS',
  );
  assert.throws(
    () => analyzeTimeline({ timeline: { fps: 12 }, clips: [clip()] }),
    (error) => error.code === 'UNSUPPORTED_TIMELINE_FPS',
  );
  assert.throws(
    () => analyzeTimeline({ timeline: { fps: 25, dropFrame: true }, clips: [clip()] }),
    (error) => error.code === 'DROP_FRAME_UNSUPPORTED',
  );
  assert.throws(
    () =>
      analyzeTimeline({
        timeline: { fps: 25, startTimecode: '00:00:00;00' },
        clips: [clip()],
      }),
    (error) => error.code === 'INVALID_TIMELINE_START_TIMECODE',
  );
});

test('클립 배열/클립 필드 검증 오류를 코드별로 던진다', () => {
  assert.throws(
    () => analyzeTimeline(input({ clips: [] })),
    (error) => error.code === 'MISSING_CLIPS',
  );
  assert.throws(
    () => analyzeTimeline(input({ clips: [null] })),
    (error) => error.code === 'INVALID_CLIP',
  );
  assert.throws(
    () =>
      analyzeTimeline(
        input({ clips: [{ startTimecode: '00:00:00:00', lengthFrames: 25 }] }),
      ),
    (error) => error.code === 'MISSING_SOURCE_FPS',
  );
  assert.throws(
    () => analyzeTimeline(input({ clips: [clip({ sourceFps: 12 })] })),
    (error) => error.code === 'UNSUPPORTED_SOURCE_FPS',
  );
  assert.throws(
    () => analyzeTimeline(input({ clips: [clip({ lengthFrames: 0 })] })),
    (error) => error.code === 'INVALID_LENGTH',
  );
});

test('마크다운 요약은 비교표·상세·검사 결과를 포함한다', () => {
  const report = analyzeTimeline(
    input({
      name: '문서 테스트',
      clips: [
        clip({ id: 'A|B', label: '파이프 포함', sourceFps: 29.97, startTimecode: '00:01:00;00', dropFrame: true, lengthFrames: 30 }),
      ],
    }),
  );
  const md = renderMarkdown(report);
  assert.ok(md.startsWith('# 몬타컷 타임코드 정합 검사 요약 — 문서 테스트'));
  assert.ok(md.includes('## 클립 비교표'));
  assert.ok(md.includes('| 클립 | 소스 fps | DF | 시작 TC |'));
  assert.ok(md.includes('## 클립별 상세'));
  assert.ok(md.includes('A\\|B'));
  assert.ok(md.includes('DROPPED_FRAME_NUMBER'));
  assert.ok(md.includes('타임코드 오류:'));
});

test('마크다운 요약은 정상 사례에서 통과 라벨을 표시한다', () => {
  const report = analyzeTimeline(input({ name: '정상' }));
  const md = renderMarkdown(report);
  assert.ok(md.includes('**종합 판정**: 통과 (`pass`)'));
  assert.ok(md.includes('| A | 25 | NDF | 00:00:00:00 | 25 |'));
  assert.ok(md.includes('- [통과] `audio.boundary`'));
  assert.equal(statusLabel('warning'), '경고');
  assert.equal(statusLabel('error'), '오류');
  assert.equal(statusLabel('unknown'), 'unknown');
});

test('renderMarkdown은 잘못된 입력에 TypeError를 던진다', () => {
  assert.throws(() => renderMarkdown(null), TypeError);
  assert.throws(() => renderMarkdown({}), TypeError);
  assert.throws(() => renderMarkdown({ clips: 'nope' }), TypeError);
});
