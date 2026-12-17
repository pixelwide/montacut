import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANCHOR_TOLERANCE_PX,
  EPS,
  clamp,
  clampScrollOffset,
  clampZoom,
  computeRenderRange,
  computeVisibleRange,
  computeZoomAnchor,
  maxScrollOffset,
  snapRangeToFrames,
} from './range.mjs';

test('clamp는 범위 밖 값을 경계로 제한한다', () => {
  assert.equal(clamp(-5, 0, 10), 0);
  assert.equal(clamp(15, 0, 10), 10);
  assert.equal(clamp(5, 0, 10), 5);
});

test('maxScrollOffset는 콘텐츠가 뷰포트보다 짧으면 0이다', () => {
  assert.equal(maxScrollOffset(10, 50, 1000), 0);
  assert.equal(maxScrollOffset(60, 20, 800), 400);
});

test('maxScrollOffset는 콘텐츠가 길면 duration*zoom-width를 반환한다', () => {
  assert.equal(maxScrollOffset(120, 60, 1200), 6000);
});

test('clampScrollOffset는 범위 내 오프셋을 그대로 둔다', () => {
  const result = clampScrollOffset(1200, 120, 60, 1200);
  assert.equal(result.effectiveOffset, 1200);
  assert.equal(result.maxOffset, 6000);
  assert.equal(result.clampKind, 'none');
});

test('clampScrollOffset는 음수 오프셋을 0으로 클램프한다', () => {
  const result = clampScrollOffset(-250, 60, 50, 1000);
  assert.equal(result.effectiveOffset, 0);
  assert.equal(result.clampKind, 'negative');
});

test('clampScrollOffset는 끝을 초과한 오프셋을 최대값으로 클램프한다', () => {
  const result = clampScrollOffset(5000, 30, 60, 1200);
  assert.equal(result.maxOffset, 600);
  assert.equal(result.effectiveOffset, 600);
  assert.equal(result.clampKind, 'end');
});

test('clampScrollOffset는 부동소수점 오차 수준 초과는 경고 없이 값만 맞춘다', () => {
  const max = maxScrollOffset(60, 50, 1000);
  const result = clampScrollOffset(max + 1e-12, 60, 50, 1000);
  assert.equal(result.effectiveOffset, max);
  assert.equal(result.clampKind, 'none');
  assert.ok(Math.abs(result.effectiveOffset - max) <= EPS);
});

test('clampZoom은 범위 내 줌을 그대로 둔다', () => {
  const result = clampZoom(60, 8, 240);
  assert.equal(result.effectiveZoom, 60);
  assert.equal(result.clampKind, 'none');
});

test('clampZoom은 하한 미만 줌을 하한으로 클램프한다', () => {
  const result = clampZoom(4, 8, 240);
  assert.equal(result.effectiveZoom, 8);
  assert.equal(result.clampKind, 'min');
});

test('clampZoom은 상한 초과 줌을 상한으로 클램프한다', () => {
  const result = clampZoom(500, 8, 240);
  assert.equal(result.effectiveZoom, 240);
  assert.equal(result.clampKind, 'max');
});

test('computeVisibleRange는 스크롤과 줌으로 보이는 시간 구간을 계산한다', () => {
  const result = computeVisibleRange({ scrollOffset: 1200, width: 1200, zoom: 60, duration: 120 });
  assert.ok(Math.abs(result.start - 20) < EPS);
  assert.ok(Math.abs(result.end - 40) < EPS);
  assert.equal(result.clampedStart, false);
  assert.equal(result.clampedEnd, false);
});

test('computeVisibleRange는 뷰포트가 시퀀스 끝을 넘으면 끝을 duration으로 자른다', () => {
  const result = computeVisibleRange({ scrollOffset: 0, width: 1000, zoom: 8, duration: 60 });
  assert.equal(result.start, 0);
  assert.equal(result.end, 60);
  assert.equal(result.clampedEnd, true);
});

test('computeVisibleRange는 음수 스크롤 입력 시 시작을 0으로 자른다', () => {
  const result = computeVisibleRange({ scrollOffset: -10, width: 100, zoom: 10, duration: 30 });
  assert.equal(result.start, 0);
  assert.equal(result.clampedStart, true);
  assert.ok(Math.abs(result.end - 9) < EPS);
});

test('computeRenderRange는 보이는 구간에 오버스캔을 초 단위로 더한다', () => {
  const result = computeRenderRange({
    visibleStart: 20,
    visibleEnd: 40,
    overscanPx: 120,
    zoom: 60,
    duration: 120,
  });
  assert.ok(Math.abs(result.overscanSec - 2) < EPS);
  assert.ok(Math.abs(result.start - 18) < EPS);
  assert.ok(Math.abs(result.end - 42) < EPS);
  assert.equal(result.clampedStart, false);
  assert.equal(result.clampedEnd, false);
});

test('computeRenderRange는 시퀀스 경계를 넘는 오버스캔을 자른다', () => {
  const result = computeRenderRange({
    visibleStart: 1,
    visibleEnd: 10,
    overscanPx: 100,
    zoom: 50,
    duration: 60,
  });
  assert.equal(result.start, 0);
  assert.equal(result.clampedStart, true);
  assert.equal(result.clampedEnd, false);
});

test('snapRangeToFrames는 시작을 내림, 끝을 올림으로 스냅한다', () => {
  const result = snapRangeToFrames(3.2906666666666665, 21.984, 24, 45);
  assert.equal(result.startFrame, 78);
  assert.equal(result.endFrame, 528);
  assert.ok(Math.abs(result.snappedStart - 3.25) < EPS);
  assert.ok(Math.abs(result.snappedEnd - 22) < EPS);
  assert.equal(result.startAdjusted, true);
  assert.equal(result.endAdjusted, true);
  assert.equal(result.totalFrames, 1080);
});

test('snapRangeToFrames는 이미 프레임 경계인 구간을 바꾸지 않는다', () => {
  const result = snapRangeToFrames(20, 40, 30, 120);
  assert.equal(result.startFrame, 600);
  assert.equal(result.endFrame, 1200);
  assert.equal(result.snappedStart, 20);
  assert.equal(result.snappedEnd, 40);
  assert.equal(result.startAdjusted, false);
  assert.equal(result.endAdjusted, false);
});

test('snapRangeToFrames는 시퀀스 끝을 넘는 끝 프레임을 전체 프레임으로 제한한다', () => {
  const result = snapRangeToFrames(9.9, 12, 30, 10);
  assert.equal(result.totalFrames, 300);
  assert.equal(result.startFrame, 297);
  assert.equal(result.endFrame, 300);
  assert.equal(result.snappedEnd, 10);
});

test('snapRangeToFrames는 길이 0 구간을 같은 프레임으로 스냅한다', () => {
  const result = snapRangeToFrames(1, 1, 30, 10);
  assert.equal(result.startFrame, 30);
  assert.equal(result.endFrame, 30);
  assert.equal(result.startAdjusted, false);
  assert.equal(result.endAdjusted, false);
});

test('computeZoomAnchor는 줌 인 시 플레이헤드 앵커를 유지한다', () => {
  const result = computeZoomAnchor({
    playheadSec: 30,
    oldZoom: 50,
    newZoom: 80,
    oldScrollOffset: 1000,
    width: 1000,
    duration: 120,
  });
  assert.ok(Math.abs(result.anchorScreenX - 500) < EPS);
  assert.ok(Math.abs(result.desiredOffset - 1900) < EPS);
  assert.ok(Math.abs(result.effectiveOffset - 1900) < EPS);
  assert.ok(Math.abs(result.driftPx) < ANCHOR_TOLERANCE_PX);
  assert.equal(result.preserved, true);
  assert.equal(result.clampKind, 'none');
});

test('computeZoomAnchor는 줌 아웃 시에도 범위 내라면 앵커를 유지한다', () => {
  const result = computeZoomAnchor({
    playheadSec: 30,
    oldZoom: 80,
    newZoom: 50,
    oldScrollOffset: 1900,
    width: 1000,
    duration: 120,
  });
  assert.ok(Math.abs(result.anchorScreenX - 500) < EPS);
  assert.ok(Math.abs(result.effectiveOffset - 1000) < EPS);
  assert.equal(result.preserved, true);
});

test('computeZoomAnchor는 음수 스크롤 클램프 시 앵커 이탈을 보고한다', () => {
  const result = computeZoomAnchor({
    playheadSec: 1,
    oldZoom: 50,
    newZoom: 25,
    oldScrollOffset: 0,
    width: 1000,
    duration: 40,
  });
  assert.equal(result.desiredOffset, -25);
  assert.equal(result.effectiveOffset, 0);
  assert.equal(result.clampKind, 'negative');
  assert.ok(Math.abs(result.driftPx - -25) < EPS);
  assert.ok(Math.abs(result.driftSec - -1) < EPS);
  assert.equal(result.preserved, false);
});

test('computeZoomAnchor는 끝 스크롤 클램프 시 앵커 이탈을 보고한다', () => {
  const result = computeZoomAnchor({
    playheadSec: 9.9,
    oldZoom: 50,
    newZoom: 200,
    oldScrollOffset: 0,
    width: 1000,
    duration: 10,
  });
  assert.equal(result.clampKind, 'end');
  assert.equal(result.effectiveOffset, 1000);
  assert.ok(Math.abs(result.driftPx - 485) < EPS);
  assert.equal(result.preserved, false);
});

test('computeZoomAnchor는 줌이 같으면 앵커 이동이 없다', () => {
  const result = computeZoomAnchor({
    playheadSec: 12.5,
    oldZoom: 40,
    newZoom: 40,
    oldScrollOffset: 300,
    width: 800,
    duration: 60,
  });
  assert.equal(result.preserved, true);
  assert.ok(Math.abs(result.driftPx) < ANCHOR_TOLERANCE_PX);
});
