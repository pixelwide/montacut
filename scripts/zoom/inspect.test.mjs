import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectTimeline } from './inspect.mjs';
import { formatMarkdown } from './markdown.mjs';

function baseInput() {
  return {
    sequence: { duration: 120, fps: 30 },
    viewport: { width: 1200, zoom: 60, scrollOffset: 1200 },
    policy: { overscanPx: 120, minClipWidthPx: 12, minZoom: 8, maxZoom: 240 },
    clips: [
      { id: 'c1', start: 5, duration: 10, track: 1 },
      { id: 'c2', start: 18, duration: 12, track: 1 },
      { id: 'c3', start: 35, duration: 10, track: 2 },
      { id: 'c4', start: 60, duration: 20, track: 2 },
    ],
  };
}

function codesOf(result) {
  return result.summary.checks.map((item) => item.code);
}

function findCheck(result, code) {
  return result.summary.checks.find((item) => item.code === code);
}

test('기본 입력에서 보이는 구간, 렌더 구간, 클립 선별을 계산한다', () => {
  const result = inspectTimeline(baseInput());
  assert.equal(result.summary.status, 'pass');
  assert.ok(Math.abs(result.viewport.visibleStart - 20) < 1e-9);
  assert.ok(Math.abs(result.viewport.visibleEnd - 40) < 1e-9);
  assert.ok(Math.abs(result.viewport.renderStart - 18) < 1e-9);
  assert.ok(Math.abs(result.viewport.renderEnd - 42) < 1e-9);
  assert.deepEqual(
    result.clips.selected.map((clip) => clip.id),
    ['c2', 'c3'],
  );
  assert.deepEqual(
    result.clips.skipped.map((clip) => clip.id),
    ['c1', 'c4'],
  );
  assert.equal(result.anchor, null);
  assert.equal(result.frames.totalFrames, 3600);
  assert.equal(result.frames.visible.startFrame, 600);
  assert.equal(result.frames.visible.endFrame, 1200);
});

test('끝을 초과한 스크롤 오프셋은 끝으로 클램프되고 경고를 낸다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    sequence: { duration: 30, fps: 30 },
    viewport: { width: 1200, zoom: 60, scrollOffset: 5000 },
    policy: { overscanPx: 60, minClipWidthPx: 12, minZoom: 8, maxZoom: 240 },
    clips: [
      { id: 'e1', start: 12, duration: 8, track: 1 },
      { id: 'e2', start: 25, duration: 5, track: 1 },
    ],
  });
  assert.equal(result.summary.status, 'warning');
  assert.equal(result.viewport.scrollClamp, 'end');
  assert.equal(result.viewport.requestedScrollOffset, 5000);
  assert.equal(result.viewport.effectiveScrollOffset, 600);
  assert.equal(result.viewport.maxScrollOffset, 600);
  assert.ok(Math.abs(result.viewport.visibleStart - 10) < 1e-9);
  assert.ok(Math.abs(result.viewport.visibleEnd - 30) < 1e-9);
  assert.equal(findCheck(result, 'SCROLL_CLAMPED_END').severity, 'warning');
});

test('음수 스크롤 오프셋은 0으로 클램프되고 경고를 낸다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    sequence: { duration: 60, fps: 30 },
    viewport: { width: 1000, zoom: 50, scrollOffset: -250 },
    policy: { overscanPx: 100, minClipWidthPx: 12, minZoom: 8, maxZoom: 240 },
    clips: [{ id: 'n1', start: 0, duration: 5, track: 1 }],
  });
  assert.equal(result.summary.status, 'warning');
  assert.equal(result.viewport.scrollClamp, 'negative');
  assert.equal(result.viewport.effectiveScrollOffset, 0);
  assert.equal(result.viewport.visibleStart, 0);
  assert.equal(findCheck(result, 'SCROLL_CLAMPED_NEGATIVE').severity, 'warning');
});

test('줌이 정책 하한보다 작으면 하한으로 클램프되고 경고를 낸다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    sequence: { duration: 60, fps: 30 },
    viewport: { width: 300, zoom: 4, scrollOffset: 40 },
    policy: { overscanPx: 80, minClipWidthPx: 12, minZoom: 8, maxZoom: 240 },
    clips: [{ id: 'z1', start: 6, duration: 5, track: 1 }],
  });
  assert.equal(result.summary.status, 'warning');
  assert.equal(result.viewport.zoomClamp, 'min');
  assert.equal(result.viewport.requestedZoom, 4);
  assert.equal(result.viewport.effectiveZoom, 8);
  assert.equal(findCheck(result, 'ZOOM_CLAMPED_MIN').severity, 'warning');
  assert.equal(findCheck(result, 'ZOOM_IN_RANGE'), undefined);
});

test('줌이 정책 상한보다 크면 상한으로 클램프되고 경고를 낸다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    viewport: { width: 1200, zoom: 500, scrollOffset: 0 },
  });
  assert.equal(result.summary.status, 'warning');
  assert.equal(result.viewport.zoomClamp, 'max');
  assert.equal(result.viewport.effectiveZoom, 240);
  assert.equal(findCheck(result, 'ZOOM_CLAMPED_MAX').severity, 'warning');
});

test('줌이 0 이하이면 오류로 분류하고 정책 하한을 기본값으로 사용한다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    sequence: { duration: 30, fps: 30 },
    viewport: { width: 900, zoom: 0, scrollOffset: 0 },
    policy: { overscanPx: 60, minClipWidthPx: 12, minZoom: 8, maxZoom: 240 },
    clips: [{ id: 'v1', start: 0, duration: 5, track: 1 }],
  });
  assert.equal(result.summary.status, 'error');
  assert.equal(result.viewport.effectiveZoom, 8);
  assert.equal(result.viewport.zoomClamp, 'none');
  assert.equal(findCheck(result, 'ZOOM_INVALID').severity, 'error');
  assert.equal(findCheck(result, 'ZOOM_CLAMPED_MIN'), undefined);
});

test('시퀀스 길이와 fps가 잘못되면 오류 코드를 내고 안전하게 계산한다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    sequence: { duration: 0, fps: -5 },
    viewport: { width: 100, zoom: 10, scrollOffset: 0 },
    policy: { overscanPx: 0, minClipWidthPx: 12, minZoom: 1, maxZoom: 100 },
    clips: [],
  });
  assert.equal(result.summary.status, 'error');
  assert.equal(findCheck(result, 'SEQUENCE_DURATION_INVALID').severity, 'error');
  assert.equal(findCheck(result, 'SEQUENCE_FPS_INVALID').severity, 'error');
  assert.equal(result.viewport.visibleStart, 0);
  assert.equal(result.viewport.visibleEnd, 0);
  assert.equal(result.frames.totalFrames, 0);
});

test('뷰포트 너비가 잘못되면 오류 코드를 낸다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    viewport: { width: 0, zoom: 10, scrollOffset: 0 },
    policy: { overscanPx: 0, minClipWidthPx: 12, minZoom: 1, maxZoom: 100 },
    clips: [],
  });
  assert.equal(result.summary.status, 'error');
  assert.equal(result.viewport.width, 1);
  assert.equal(findCheck(result, 'VIEWPORT_WIDTH_INVALID').severity, 'error');
});

test('스크롤 오프셋이 숫자가 아니면 오류 코드를 낸다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    viewport: { width: 1200, zoom: 60, scrollOffset: 'abc' },
  });
  assert.equal(result.summary.status, 'error');
  assert.equal(result.viewport.requestedScrollOffset, 0);
  assert.equal(findCheck(result, 'SCROLL_OFFSET_INVALID').severity, 'error');
});

test('정책 값이 잘못되면 오류 코드를 내고 기본 정책으로 보정한다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    policy: { overscanPx: -1, minClipWidthPx: -2, minZoom: 100, maxZoom: 50 },
  });
  assert.equal(result.summary.status, 'error');
  assert.equal(findCheck(result, 'POLICY_OVERSCAN_INVALID').severity, 'error');
  assert.equal(findCheck(result, 'POLICY_MIN_CLIP_WIDTH_INVALID').severity, 'error');
  assert.equal(findCheck(result, 'POLICY_ZOOM_RANGE_INVALID').severity, 'error');
  assert.equal(result.input.policy.minZoom, 1);
  assert.equal(result.input.policy.maxZoom, 1000);
  assert.equal(result.input.policy.overscanPx, 0);
});

test('플레이헤드 기준 줌 인 시 앵커가 유지되면 통과한다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    viewport: { width: 1000, zoom: 50, scrollOffset: 1000 },
    policy: { overscanPx: 100, minClipWidthPx: 12, minZoom: 8, maxZoom: 240 },
    playhead: { time: 30, targetZoom: 80 },
    clips: [{ id: 'a1', start: 22, duration: 6, track: 1 }],
  });
  assert.equal(result.summary.status, 'pass');
  assert.equal(result.anchor.preserved, true);
  assert.ok(Math.abs(result.anchor.anchorScreenX - 500) < 1e-9);
  assert.ok(Math.abs(result.anchor.effectiveOffset - 1900) < 1e-9);
  assert.equal(findCheck(result, 'ANCHOR_ZOOM_OK').severity, 'pass');
});

test('플레이헤드 앵커 줌에서 스크롤 클램프가 발생하면 경고와 이탈량을 보고한다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    sequence: { duration: 40, fps: 30 },
    viewport: { width: 1000, zoom: 50, scrollOffset: 0 },
    policy: { overscanPx: 100, minClipWidthPx: 12, minZoom: 8, maxZoom: 240 },
    playhead: { time: 1, targetZoom: 25 },
    clips: [{ id: 'w1', start: 2, duration: 5, track: 1 }],
  });
  assert.equal(result.summary.status, 'warning');
  assert.equal(result.anchor.preserved, false);
  assert.equal(result.anchor.offsetClampKind, 'negative');
  assert.ok(Math.abs(result.anchor.driftPx - -25) < 1e-9);
  assert.equal(findCheck(result, 'ANCHOR_ZOOM_CLAMPED').severity, 'warning');
});

test('플레이헤드 시각이 시퀀스 범위를 벗어나면 경고하고 보정한다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    sequence: { duration: 30, fps: 30 },
    viewport: { width: 900, zoom: 30, scrollOffset: 0 },
    policy: { overscanPx: 0, minClipWidthPx: 12, minZoom: 8, maxZoom: 240 },
    playhead: { time: 40, targetZoom: 30 },
    clips: [{ id: 'p1', start: 1, duration: 4, track: 1 }],
  });
  assert.equal(result.summary.status, 'warning');
  assert.equal(result.anchor.playheadSec, 30);
  assert.equal(findCheck(result, 'PLAYHEAD_OUT_OF_RANGE').severity, 'warning');
});

test('플레이헤드 목표 줌이 정책 범위를 벗어나면 보정 경고를 낸다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    sequence: { duration: 60, fps: 30 },
    viewport: { width: 1000, zoom: 50, scrollOffset: 500 },
    policy: { overscanPx: 100, minClipWidthPx: 12, minZoom: 8, maxZoom: 240 },
    playhead: { time: 20, targetZoom: 500 },
    clips: [{ id: 'p1', start: 12, duration: 4, track: 1 }],
  });
  assert.equal(result.summary.status, 'warning');
  assert.equal(result.anchor.requestedTargetZoom, 500);
  assert.equal(result.anchor.effectiveTargetZoom, 240);
  assert.equal(result.anchor.targetZoomClamp, 'max');
  assert.equal(findCheck(result, 'PLAYHEAD_ZOOM_CLAMPED').severity, 'warning');
});

test('플레이헤드 시각이 숫자가 아니면 오류를 낸다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    playhead: { time: 'abc', targetZoom: 60 },
  });
  assert.equal(result.summary.status, 'error');
  assert.equal(result.anchor, null);
  assert.equal(findCheck(result, 'PLAYHEAD_TIME_INVALID').severity, 'error');
});

test('플레이헤드 목표 줌이 0 이하이면 오류를 낸다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    playhead: { time: 30, targetZoom: 0 },
  });
  assert.equal(result.summary.status, 'error');
  assert.equal(result.anchor, null);
  assert.equal(findCheck(result, 'PLAYHEAD_ZOOM_INVALID').severity, 'error');
});

test('플레이헤드 정보가 객체가 아니면 오류를 낸다', () => {
  const result = inspectTimeline({ ...baseInput(), playhead: 5 });
  assert.equal(result.summary.status, 'error');
  assert.equal(result.anchor, null);
  assert.equal(findCheck(result, 'PLAYHEAD_INVALID').severity, 'error');
});

test('잘못된 클립은 경고로 건너뛰고 범위 이탈·중복 id를 보고한다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    sequence: { duration: 30, fps: 30 },
    viewport: { width: 900, zoom: 30, scrollOffset: 0 },
    policy: { overscanPx: 0, minClipWidthPx: 12, minZoom: 8, maxZoom: 240 },
    clips: [
      null,
      { id: 'badStart', start: 'x', duration: 2, track: 1 },
      { id: 'badDur', start: 1, duration: 0, track: 1 },
      { id: 'badTrack', start: 1, duration: 2, track: 'a' },
      { id: 'dup', start: 1, duration: 2, track: 1 },
      { id: 'dup', start: 5, duration: 2, track: 1 },
      { id: 'out', start: -1, duration: 5, track: 2 },
    ],
  });
  assert.equal(result.summary.status, 'warning');
  assert.equal(findCheck(result, 'CLIP_INVALID').severity, 'warning');
  assert.equal(findCheck(result, 'CLIP_TIME_INVALID').severity, 'warning');
  assert.equal(findCheck(result, 'CLIP_DURATION_INVALID').severity, 'warning');
  assert.equal(findCheck(result, 'CLIP_TRACK_INVALID').severity, 'warning');
  assert.equal(findCheck(result, 'CLIP_ID_DUPLICATE').severity, 'warning');
  assert.equal(findCheck(result, 'CLIP_OUT_OF_SEQUENCE').severity, 'warning');
  assert.deepEqual(
    result.clips.selected.map((clip) => clip.id),
    ['dup', 'dup', 'out'],
  );
});

test('축약 표시 클립이 있으면 경고하고 collapsedIds에 기록한다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    sequence: { duration: 60, fps: 30 },
    viewport: { width: 800, zoom: 20, scrollOffset: 200 },
    policy: { overscanPx: 40, minClipWidthPx: 12, minZoom: 8, maxZoom: 240 },
    clips: [
      { id: 's1', start: 12, duration: 0.4, track: 1 },
      { id: 's2', start: 20, duration: 1, track: 1 },
      { id: 's3', start: 30, duration: 0.5, track: 2 },
    ],
  });
  assert.equal(result.summary.status, 'warning');
  assert.deepEqual(result.clips.collapsedIds, ['s1', 's3']);
  assert.equal(findCheck(result, 'CLIPS_COLLAPSED').severity, 'warning');
  const s1 = result.clips.selected.find((clip) => clip.id === 's1');
  assert.equal(s1.collapsed, true);
  assert.ok(Math.abs(s1.displayWidthPx - 8) < 1e-9);
});

test('프레임 스냅 결과를 보이는 구간과 렌더 구간 모두에 기록한다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    sequence: { duration: 45, fps: 24 },
    viewport: { width: 701, zoom: 37.5, scrollOffset: 123.4 },
    policy: { overscanPx: 0, minClipWidthPx: 12, minZoom: 8, maxZoom: 240 },
    clips: [{ id: 'f1', start: 3, duration: 4, track: 1 }],
  });
  assert.equal(result.summary.status, 'pass');
  assert.equal(result.frames.visible.startFrame, 78);
  assert.equal(result.frames.visible.endFrame, 528);
  assert.ok(Math.abs(result.frames.visible.snappedStart - 3.25) < 1e-9);
  assert.ok(Math.abs(result.frames.visible.snappedEnd - 22) < 1e-9);
  assert.equal(result.frames.visible.startAdjusted, true);
  assert.equal(result.frames.visible.endAdjusted, true);
  assert.deepEqual(result.frames.render, result.frames.visible);
  assert.equal(findCheck(result, 'FRAME_SNAP_OK').severity, 'pass');
});

test('결과 JSON은 직렬화 후에도 동일하다', () => {
  const result = inspectTimeline(baseInput());
  const roundTrip = JSON.parse(JSON.stringify(result));
  assert.deepEqual(roundTrip, result);
});

test('요약 counts와 status는 checks에서 일관되게 계산된다', () => {
  const result = inspectTimeline({
    ...baseInput(),
    sequence: { duration: 30, fps: 30 },
    viewport: { width: 1200, zoom: 60, scrollOffset: 5000 },
    policy: { overscanPx: 60, minClipWidthPx: 12, minZoom: 8, maxZoom: 240 },
    clips: [{ id: 'e1', start: 12, duration: 8, track: 1 }],
  });
  const counts = { pass: 0, warning: 0, error: 0 };
  for (const item of result.summary.checks) {
    counts[item.severity] += 1;
  }
  assert.deepEqual(result.summary.counts, counts);
  assert.equal(result.summary.status, 'warning');
  assert.ok(counts.warning > 0);
  assert.equal(counts.error, 0);
});

test('클립 목록이 없으면 빈 목록으로 통과 계산한다', () => {
  const input = baseInput();
  delete input.clips;
  const result = inspectTimeline(input);
  assert.equal(result.summary.status, 'pass');
  assert.deepEqual(result.clips.selected, []);
  assert.deepEqual(result.clips.skipped, []);
  assert.equal(result.input.clipCount, 0);
  assert.equal(findCheck(result, 'CLIPS_NOT_ARRAY'), undefined);
});

test('클립 목록이 배열이 아니면 오류를 낸다', () => {
  const result = inspectTimeline({ ...baseInput(), clips: 'oops' });
  assert.equal(result.summary.status, 'error');
  assert.equal(findCheck(result, 'CLIPS_NOT_ARRAY').severity, 'error');
});

test('마크다운 요약은 제목·판정·검사 코드를 포함한다', () => {
  const passResult = inspectTimeline(baseInput());
  const passMd = formatMarkdown(passResult);
  assert.match(passMd, /^# 몬타컷 타임라인 가상화 범위 검사 결과/);
  assert.match(passMd, /판정: \*\*통과\*\*/);
  assert.match(passMd, /보이는 시간 구간/);
  assert.match(passMd, /CLIPS_DISPLAY_OK/);
  assert.match(passMd, /이 결과는 제안이며 검수 후 반영됩니다\./);
  assert.match(passMd, /플레이헤드 정보가 입력되지 않았습니다\./);
});

test('마크다운 요약은 경고·오류 판정과 앵커 정보를 표현한다', () => {
  const warnResult = inspectTimeline({
    ...baseInput(),
    sequence: { duration: 40, fps: 30 },
    viewport: { width: 1000, zoom: 50, scrollOffset: 0 },
    policy: { overscanPx: 100, minClipWidthPx: 12, minZoom: 8, maxZoom: 240 },
    playhead: { time: 1, targetZoom: 25 },
    clips: [{ id: 'w1', start: 2, duration: 5, track: 1 }],
  });
  const warnMd = formatMarkdown(warnResult);
  assert.match(warnMd, /판정: \*\*경고\*\*/);
  assert.match(warnMd, /ANCHOR_ZOOM_CLAMPED/);
  assert.match(warnMd, /앵커 유지 \| 아니오/);

  const errorResult = inspectTimeline({
    ...baseInput(),
    viewport: { width: 900, zoom: 0, scrollOffset: 0 },
  });
  const errorMd = formatMarkdown(errorResult);
  assert.match(errorMd, /판정: \*\*오류\*\*/);
  assert.match(errorMd, /ZOOM_INVALID/);
});
