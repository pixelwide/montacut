import test from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLES, SAMPLE_IDS, getSample } from './samples.mjs';
import { checkExport } from './checker.mjs';
import { CODES, SEVERITY } from './codes.mjs';

function codesOf(plan) {
  return plan.issues.map((i) => i.code);
}

function hasIssue(plan, code, severity) {
  return plan.issues.some((i) => i.code === code && (severity === undefined || i.severity === severity));
}

function baseTimeline(overrides = {}) {
  return {
    id: 'inline',
    fps: 30,
    totalFrames: 600,
    mode: 'inout',
    inFrame: 100,
    outFrame: 300,
    handleFrames: 0,
    includeAudio: true,
    includeSubtitles: true,
    selectedClipIds: [],
    tracks: [
      { id: 'v1', type: 'video', clips: [{ id: 'v-1', start: 0, end: 600 }] },
      { id: 'a1', type: 'audio', clips: [{ id: 'a-1', start: 0, end: 600 }] },
      { id: 's1', type: 'subtitle', clips: [{ id: 's-1', start: 0, end: 600 }] },
    ],
    ...overrides,
  };
}

test('합성 샘플은 최소 8건이며 필수 시나리오를 포함한다', () => {
  assert.ok(SAMPLES.length >= 8);
  for (const id of [
    'normal-inout',
    'inverted-inout',
    'selection-partial-overlap',
    'empty-segment',
    'handle-boundary-exceed',
    'subtitle-misaligned',
    'full-mode',
    'frame-boundary',
  ]) {
    assert.ok(SAMPLE_IDS.includes(id), `필수 샘플 누락: ${id}`);
  }
});

test('모든 샘플은 검사 가능한 계획 JSON 구조를 반환한다', () => {
  for (const sample of SAMPLES) {
    const plan = checkExport(sample);
    assert.equal(plan.id, sample.id);
    assert.ok(['error', 'warning', 'pass'].includes(plan.status));
    assert.ok(Array.isArray(plan.issues));
    assert.equal(plan.summary.errors, plan.issues.filter((i) => i.severity === 'error').length);
    assert.equal(plan.summary.warnings, plan.issues.filter((i) => i.severity === 'warning').length);
    assert.equal(typeof plan.output.frames, 'number');
    assert.ok(plan.output.clips && Array.isArray(plan.output.clips.video));
    assert.doesNotThrow(() => JSON.stringify(plan));
  }
});

test('normal-inout: 통과, 예상 출력 길이 180프레임/6초', () => {
  const plan = checkExport(getSample('normal-inout'));
  assert.equal(plan.status, 'pass');
  assert.deepEqual(plan.issues, []);
  assert.deepEqual(plan.range.final, { start: 120, end: 300 });
  assert.equal(plan.output.frames, 180);
  assert.equal(plan.output.seconds, 6);
  assert.equal(plan.output.clips.video.length, 1);
  assert.deepEqual(
    { start: plan.output.clips.video[0].start, end: plan.output.clips.video[0].end },
    { start: 120, end: 300 },
  );
});

test('inverted-inout: 인아웃_역전 오류와 출력 길이 0', () => {
  const plan = checkExport(getSample('inverted-inout'));
  assert.equal(plan.status, 'error');
  assert.ok(hasIssue(plan, CODES.IN_OUT_INVERTED, SEVERITY.ERROR));
  assert.equal(plan.output.frames, 0);
  assert.equal(plan.range.final, null);
  assert.equal(plan.output.start, null);
});

test('selection-partial-overlap: 부분 포함 경고와 잘린 출력 구간', () => {
  const plan = checkExport(getSample('selection-partial-overlap'));
  assert.equal(plan.status, 'warning');
  assert.ok(hasIssue(plan, CODES.SELECTION_PARTIAL_OVERLAP, SEVERITY.WARNING));
  assert.deepEqual(plan.range.selection, { start: 200, end: 500 });
  assert.deepEqual(plan.range.final, { start: 200, end: 500 });
  assert.equal(plan.output.frames, 300);
  assert.equal(plan.output.clips.video.length, 1);
  assert.deepEqual(
    { start: plan.output.clips.video[0].start, end: plan.output.clips.video[0].end },
    { start: 200, end: 500 },
  );
  assert.deepEqual(plan.selection.included[0], {
    id: 'v-2',
    requestedStart: 150,
    requestedEnd: 500,
    includedStart: 200,
    includedEnd: 500,
  });
});

test('empty-segment: 빈 구간 경고와 빈틈 상세', () => {
  const plan = checkExport(getSample('empty-segment'));
  assert.equal(plan.status, 'warning');
  assert.ok(hasIssue(plan, CODES.EMPTY_SEGMENT, SEVERITY.WARNING));
  const issue = plan.issues.find((i) => i.code === CODES.EMPTY_SEGMENT);
  assert.deepEqual(issue.details.gaps, [{ start: 500, end: 700 }]);
  assert.equal(plan.output.clips.video.length, 0);
  assert.ok(hasIssue(plan, CODES.AUDIO_MISSING, SEVERITY.WARNING));
});

test('handle-boundary-exceed: 핸들 경계 초과 경고와 클램프', () => {
  const plan = checkExport(getSample('handle-boundary-exceed'));
  assert.equal(plan.status, 'warning');
  assert.ok(hasIssue(plan, CODES.HANDLE_OUT_OF_BOUNDS, SEVERITY.WARNING));
  assert.deepEqual(plan.range.final, { start: 0, end: 130 });
  assert.equal(plan.output.frames, 130);
  assert.equal(plan.range.handle.clampedStart, true);
  assert.equal(plan.range.handle.clampedEnd, false);
  assert.equal(plan.range.handle.appliedStart, 20);
  assert.equal(plan.range.handle.appliedEnd, 30);
  assert.equal(plan.issues.length, 1);
});

test('subtitle-misaligned: 자막 구간 불일치 경고와 빈틈', () => {
  const plan = checkExport(getSample('subtitle-misaligned'));
  assert.equal(plan.status, 'warning');
  assert.ok(hasIssue(plan, CODES.SUBTITLE_MISMATCH, SEVERITY.WARNING));
  const issue = plan.issues.find((i) => i.code === CODES.SUBTITLE_MISMATCH);
  assert.deepEqual(issue.details.gaps, [
    { start: 120, end: 150 },
    { start: 260, end: 300 },
  ]);
  assert.equal(plan.output.frames, 180);
});

test('full-mode: 전체 타임라인 통과, 인/아웃과 핸들 무시', () => {
  const plan = checkExport(getSample('full-mode'));
  assert.equal(plan.status, 'pass');
  assert.deepEqual(plan.issues, []);
  assert.deepEqual(plan.range.requested, { start: 0, end: 720 });
  assert.deepEqual(plan.range.final, { start: 0, end: 720 });
  assert.equal(plan.output.frames, 720);
  assert.equal(plan.output.seconds, 30);
  assert.equal(plan.range.handle.clampedStart, false);
  assert.equal(plan.range.handle.clampedEnd, false);
});

test('frame-boundary: [100,200) 경계에서 통과하고 200 프레임은 제외', () => {
  const plan = checkExport(getSample('frame-boundary'));
  assert.equal(plan.status, 'pass');
  assert.deepEqual(plan.issues, []);
  assert.deepEqual(plan.range.final, { start: 100, end: 200 });
  assert.equal(plan.output.frames, 100);
  assert.equal(plan.output.clips.video.length, 1);
  assert.equal(plan.output.clips.video[0].id, 'v-2');
  assert.deepEqual(
    { start: plan.output.clips.video[0].start, end: plan.output.clips.video[0].end },
    { start: 100, end: 200 },
  );
});

test('out-of-range: 아웃 프레임 초과 오류', () => {
  const plan = checkExport(getSample('out-of-range'));
  assert.equal(plan.status, 'error');
  assert.ok(hasIssue(plan, CODES.FRAME_OUT_OF_RANGE, SEVERITY.ERROR));
  assert.equal(plan.range.final, null);
  assert.equal(plan.output.frames, 0);
});

test('silence-only: 무음만 남는 구간 경고', () => {
  const plan = checkExport(getSample('silence-only'));
  assert.equal(plan.status, 'warning');
  assert.ok(hasIssue(plan, CODES.SILENCE_ONLY, SEVERITY.WARNING));
  assert.ok(!hasIssue(plan, CODES.AUDIO_MISMATCH));
  assert.ok(!hasIssue(plan, CODES.AUDIO_MISSING));
});

test('no-selected-clips: 선택 클립 없음 오류', () => {
  const plan = checkExport(getSample('no-selected-clips'));
  assert.equal(plan.status, 'error');
  assert.ok(hasIssue(plan, CODES.NO_SELECTED_CLIPS, SEVERITY.ERROR));
  assert.equal(plan.output.frames, 0);
});

test('audio-misaligned: 오디오 구간 불일치 경고', () => {
  const plan = checkExport(getSample('audio-misaligned'));
  assert.equal(plan.status, 'warning');
  assert.ok(hasIssue(plan, CODES.AUDIO_MISMATCH, SEVERITY.WARNING));
  const issue = plan.issues.find((i) => i.code === CODES.AUDIO_MISMATCH);
  assert.deepEqual(issue.details.gaps, [{ start: 200, end: 400 }]);
});

test('선택한 클립 ID가 영상 트랙에 없으면 선택_클립_미존재 오류', () => {
  const input = getSample('selection-partial-overlap');
  input.selectedClipIds = ['missing-clip'];
  const plan = checkExport(input);
  assert.ok(hasIssue(plan, CODES.SELECTED_CLIP_NOT_FOUND, SEVERITY.ERROR));
  assert.equal(plan.status, 'error');
});

test('선택 클립이 인/아웃과 전혀 겹치지 않으면 범위 이탈 경고와 겹침 없음 오류', () => {
  const input = baseTimeline({
    mode: 'selection',
    inFrame: 100,
    outFrame: 200,
    selectedClipIds: ['v-left'],
  });
  input.tracks = [
    {
      id: 'v1',
      type: 'video',
      clips: [
        { id: 'v-left', start: 10, end: 50 },
        { id: 'v-main', start: 100, end: 200 },
      ],
    },
    { id: 'a1', type: 'audio', clips: [{ id: 'a-1', start: 0, end: 600 }] },
    { id: 's1', type: 'subtitle', clips: [{ id: 's-1', start: 0, end: 600 }] },
  ];
  const plan = checkExport(input);
  assert.ok(hasIssue(plan, CODES.SELECTION_CLIP_OUTSIDE, SEVERITY.WARNING));
  assert.ok(hasIssue(plan, CODES.SELECTION_NO_OVERLAP, SEVERITY.ERROR));
  assert.equal(plan.status, 'error');
});

test('선택 클립이 인/아웃과 정확히 일치하면 부분 포함 경고 없음', () => {
  const input = baseTimeline({
    mode: 'selection',
    inFrame: 100,
    outFrame: 200,
    selectedClipIds: ['v-2'],
  });
  input.tracks = [
    {
      id: 'v1',
      type: 'video',
      clips: [
        { id: 'v-1', start: 0, end: 100 },
        { id: 'v-2', start: 100, end: 200 },
        { id: 'v-3', start: 200, end: 600 },
      ],
    },
    { id: 'a1', type: 'audio', clips: [{ id: 'a-1', start: 0, end: 600 }] },
    { id: 's1', type: 'subtitle', clips: [{ id: 's-1', start: 0, end: 600 }] },
  ];
  const plan = checkExport(input);
  assert.equal(plan.status, 'pass');
  assert.deepEqual(plan.issues, []);
  assert.deepEqual(plan.range.final, { start: 100, end: 200 });
  assert.equal(plan.output.frames, 100);
});

test('선택한 두 클립 사이 빈틈은 빈 구간 경고로 잡힌다', () => {
  const input = baseTimeline({
    mode: 'selection',
    inFrame: 0,
    outFrame: 600,
    selectedClipIds: ['v-a', 'v-b'],
  });
  input.tracks = [
    {
      id: 'v1',
      type: 'video',
      clips: [
        { id: 'v-a', start: 100, end: 200 },
        { id: 'v-b', start: 300, end: 400 },
      ],
    },
    { id: 'a1', type: 'audio', clips: [{ id: 'a-1', start: 0, end: 600 }] },
    { id: 's1', type: 'subtitle', clips: [{ id: 's-1', start: 0, end: 600 }] },
  ];
  const plan = checkExport(input);
  assert.equal(plan.status, 'warning');
  assert.deepEqual(plan.range.selection, { start: 100, end: 400 });
  assert.equal(plan.output.frames, 300);
  const issue = plan.issues.find((i) => i.code === CODES.EMPTY_SEGMENT);
  assert.ok(issue);
  assert.deepEqual(issue.details.gaps, [{ start: 200, end: 300 }]);
});

test('핸들 확장이 경계 안이면 경고 없이 양쪽으로 늘어난다', () => {
  const input = baseTimeline({ inFrame: 100, outFrame: 200, handleFrames: 20 });
  const plan = checkExport(input);
  assert.equal(plan.status, 'pass');
  assert.deepEqual(plan.range.final, { start: 80, end: 220 });
  assert.equal(plan.output.frames, 140);
  assert.equal(plan.range.handle.appliedStart, 20);
  assert.equal(plan.range.handle.appliedEnd, 20);
  assert.equal(plan.range.handle.clampedStart, false);
  assert.equal(plan.range.handle.clampedEnd, false);
});

test('핸들 확장이 뒤 경계만 초과하면 뒤만 클램프된다', () => {
  const input = baseTimeline({ totalFrames: 600, inFrame: 500, outFrame: 580, handleFrames: 30 });
  const plan = checkExport(input);
  assert.equal(plan.status, 'warning');
  assert.deepEqual(plan.range.final, { start: 470, end: 600 });
  assert.equal(plan.output.frames, 130);
  assert.equal(plan.range.handle.clampedStart, false);
  assert.equal(plan.range.handle.clampedEnd, true);
  assert.ok(hasIssue(plan, CODES.HANDLE_OUT_OF_BOUNDS, SEVERITY.WARNING));
});

test('오디오 제외 옵션이면 오디오 누락/불일치를 검사하지 않는다', () => {
  const input = baseTimeline({ includeAudio: false });
  input.tracks = [
    { id: 'v1', type: 'video', clips: [{ id: 'v-1', start: 0, end: 600 }] },
    { id: 's1', type: 'subtitle', clips: [{ id: 's-1', start: 0, end: 600 }] },
  ];
  const plan = checkExport(input);
  assert.equal(plan.status, 'pass');
  assert.deepEqual(plan.output.clips.audio, []);
  assert.equal(plan.requested.includeAudio, false);
});

test('자막 제외 옵션이면 자막 누락/불일치를 검사하지 않는다', () => {
  const input = baseTimeline({ includeSubtitles: false });
  input.tracks = [
    { id: 'v1', type: 'video', clips: [{ id: 'v-1', start: 0, end: 600 }] },
    { id: 'a1', type: 'audio', clips: [{ id: 'a-1', start: 0, end: 600 }] },
  ];
  const plan = checkExport(input);
  assert.equal(plan.status, 'pass');
  assert.deepEqual(plan.output.clips.subtitle, []);
  assert.equal(plan.requested.includeSubtitles, false);
});

test('자막 트랙이 없고 자막 포함이면 자막_누락 경고', () => {
  const input = baseTimeline();
  input.tracks = [
    { id: 'v1', type: 'video', clips: [{ id: 'v-1', start: 0, end: 600 }] },
    { id: 'a1', type: 'audio', clips: [{ id: 'a-1', start: 0, end: 600 }] },
  ];
  const plan = checkExport(input);
  assert.ok(hasIssue(plan, CODES.SUBTITLE_MISSING, SEVERITY.WARNING));
  assert.equal(plan.status, 'warning');
});

test('음소거 클립과 소리 있는 클립이 섞이면 무음 경고 없음', () => {
  const input = baseTimeline({ inFrame: 0, outFrame: 400 });
  input.tracks = [
    { id: 'v1', type: 'video', clips: [{ id: 'v-1', start: 0, end: 600 }] },
    {
      id: 'a1',
      type: 'audio',
      clips: [
        { id: 'a-silent', start: 0, end: 200, silent: true },
        { id: 'a-loud', start: 200, end: 400 },
      ],
    },
    { id: 's1', type: 'subtitle', clips: [{ id: 's-1', start: 0, end: 600 }] },
  ];
  const plan = checkExport(input);
  assert.equal(plan.status, 'pass');
  assert.ok(!hasIssue(plan, CODES.SILENCE_ONLY));
});

test('영상 클립 사이 빈틈은 빈_구간 경고와 gaps 상세로 보고된다', () => {
  const input = baseTimeline({ inFrame: 0, outFrame: 300 });
  input.tracks = [
    {
      id: 'v1',
      type: 'video',
      clips: [
        { id: 'v-1', start: 0, end: 100 },
        { id: 'v-2', start: 150, end: 300 },
      ],
    },
    { id: 'a1', type: 'audio', clips: [{ id: 'a-1', start: 0, end: 600 }] },
    { id: 's1', type: 'subtitle', clips: [{ id: 's-1', start: 0, end: 600 }] },
  ];
  const plan = checkExport(input);
  const issue = plan.issues.find((i) => i.code === CODES.EMPTY_SEGMENT);
  assert.ok(issue);
  assert.deepEqual(issue.details.gaps, [{ start: 100, end: 150 }]);
});

test('잘못된 핸들 값은 프레임_값_오류', () => {
  const plan = checkExport(baseTimeline({ handleFrames: -5 }));
  assert.equal(plan.status, 'error');
  assert.ok(hasIssue(plan, CODES.INVALID_FRAME, SEVERITY.ERROR));
});

test('알 수 없는 모드는 모드_오류', () => {
  const plan = checkExport(baseTimeline({ mode: 'bogus' }));
  assert.equal(plan.status, 'error');
  assert.ok(hasIssue(plan, CODES.UNKNOWN_MODE, SEVERITY.ERROR));
  assert.equal(plan.mode, null);
});

test('타임라인 길이가 0 이하면 타임라인_길이_오류', () => {
  const plan = checkExport(baseTimeline({ totalFrames: 0, mode: 'full' }));
  assert.equal(plan.status, 'error');
  assert.ok(hasIssue(plan, CODES.INVALID_TIMELINE, SEVERITY.ERROR));
  assert.equal(plan.timeline.totalFrames, null);
});

test('길이 0 클립은 클립_구간_오류', () => {
  const input = baseTimeline();
  input.tracks = [
    {
      id: 'v1',
      type: 'video',
      clips: [
        { id: 'v-zero', start: 100, end: 100 },
        { id: 'v-1', start: 0, end: 600 },
      ],
    },
    { id: 'a1', type: 'audio', clips: [{ id: 'a-1', start: 0, end: 600 }] },
    { id: 's1', type: 'subtitle', clips: [{ id: 's-1', start: 0, end: 600 }] },
  ];
  const plan = checkExport(input);
  assert.equal(plan.status, 'error');
  assert.ok(hasIssue(plan, CODES.INVALID_CLIP, SEVERITY.ERROR));
});

test('타임라인을 넘는 클립은 클립_구간_오류', () => {
  const input = baseTimeline();
  input.tracks = [
    { id: 'v1', type: 'video', clips: [{ id: 'v-over', start: 500, end: 700 }] },
    { id: 'a1', type: 'audio', clips: [{ id: 'a-1', start: 0, end: 600 }] },
    { id: 's1', type: 'subtitle', clips: [{ id: 's-1', start: 0, end: 600 }] },
  ];
  const plan = checkExport(input);
  assert.ok(hasIssue(plan, CODES.INVALID_CLIP, SEVERITY.ERROR));
});

test('인/아웃이 정수가 아니면 프레임_값_오류', () => {
  const plan = checkExport(baseTimeline({ inFrame: 100.5 }));
  assert.equal(plan.status, 'error');
  assert.ok(hasIssue(plan, CODES.INVALID_FRAME, SEVERITY.ERROR));
});

test('오류와 경고가 함께 있으면 상태는 오류가 우선한다', () => {
  const input = baseTimeline({ mode: 'inout', inFrame: 420, outFrame: 300 });
  const plan = checkExport(input);
  assert.equal(plan.status, 'error');
  assert.equal(plan.summary.status, 'error');
  assert.ok(plan.summary.errors >= 1);
});

test('검사기는 입력 객체를 변경하지 않는다', () => {
  const sample = getSample('selection-partial-overlap');
  const snapshot = structuredClone(sample);
  checkExport(sample);
  assert.deepEqual(sample, snapshot);
});

test('getSample은 복제본을 반환해 원본 샘플을 보호한다', () => {
  const a = getSample('normal-inout');
  a.inFrame = 999;
  const b = getSample('normal-inout');
  assert.equal(b.inFrame, 120);
});

test('같은 입력은 항상 같은 결과를 낸다(결정적)', () => {
  const sample = getSample('subtitle-misaligned');
  const first = checkExport(sample);
  const second = checkExport(sample);
  assert.deepEqual(first, second);
});
