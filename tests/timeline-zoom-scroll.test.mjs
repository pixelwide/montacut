import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createTimelineZoomScroll,
  executeCommand,
  timelineZoomScroll,
  clamp,
  clampZoom,
  clampScrollLeft,
  computeMaxScrollLeft,
  computeVisibleRange,
  zoomAtAnchor,
  computeFitAll,
  computeFitRange,
  chooseTickInterval,
  formatRulerLabel,
  generateRulerTicks,
  normalizeWheelZoom,
  normalizePinchZoom,
  normalizeKeyboardZoom,
  normalizeZoomInput,
  MIN_PX_PER_SEC,
  MAX_PX_PER_SEC,
  ZOOM_STEP_FACTOR,
  DEFAULT_MIN_TICK_SPACING_PX,
} from '../src/modules/timeline-zoom-scroll.mjs';

const near = (actual, expected, eps = 1e-6) => {
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${actual} ≈ ${expected}`);
};

test('clamp / clampZoom: 범위 클램프와 잘못된 입력 방어', () => {
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-1, 0, 10), 0);
  assert.equal(clamp(99, 0, 10), 10);
  assert.equal(clamp(NaN, 2, 10), 2);

  assert.equal(clampZoom(100), 100);
  assert.equal(clampZoom(0), MIN_PX_PER_SEC);
  assert.equal(clampZoom(-50), MIN_PX_PER_SEC);
  assert.equal(clampZoom(NaN), MIN_PX_PER_SEC);
  assert.equal(clampZoom(Infinity), MIN_PX_PER_SEC);
  assert.equal(clampZoom(1e9), MAX_PX_PER_SEC);
  assert.equal(clampZoom(5, 10, 20), 10);
  assert.equal(clampZoom(50, 10, 20), 20);
  assert.equal(clampZoom(15, 20, 10), 20, 'min>max 이면 min으로 방어');
});

test('computeMaxScrollLeft / clampScrollLeft', () => {
  assert.equal(computeMaxScrollLeft(10, 100, 800), 200);
  assert.equal(computeMaxScrollLeft(5, 100, 800), 0);
  assert.equal(computeMaxScrollLeft(0, 100, 800), 0);
  assert.equal(computeMaxScrollLeft(NaN, 100, 800), 0);

  assert.equal(clampScrollLeft(-10, 2000, 800), 0);
  assert.equal(clampScrollLeft(50, 2000, 800), 50);
  assert.equal(clampScrollLeft(9999, 2000, 800), 1200);
  assert.equal(clampScrollLeft(NaN, 2000, 800), 0);
  assert.equal(clampScrollLeft(10, 500, 800), 0);
});

test('computeVisibleRange: 가시 시간 구간과 스크롤 클램프', () => {
  const r = computeVisibleRange({ scrollLeft: 200, viewportWidth: 800, pxPerSec: 100, duration: 10 });
  near(r.start, 2);
  near(r.end, 10);
  near(r.duration, 8);
  near(r.maxScrollLeft, 200);

  const early = computeVisibleRange({ scrollLeft: -50, viewportWidth: 800, pxPerSec: 100, duration: 20 });
  near(early.start, 0);
  near(early.end, 8);
  near(early.maxScrollLeft, 1200);

  const zero = computeVisibleRange({ scrollLeft: 0, viewportWidth: 800, pxPerSec: 100, duration: 0 });
  assert.equal(zero.start, 0);
  assert.equal(zero.end, 0);
  assert.equal(zero.duration, 0);
});

test('zoomAtAnchor: 커서 앵커 시간 고정', () => {
  const before = { pxPerSec: 100, scrollLeft: 300, viewportWidth: 800, duration: 20 };
  const anchorX = 250;
  const anchorTimeBefore = (before.scrollLeft + anchorX) / before.pxPerSec;
  const res = zoomAtAnchor({ ...before, anchorX }, 2, 1, 4000);
  assert.equal(res.pxPerSec, 200);
  const anchorTimeAfter = (res.scrollLeft + anchorX) / res.pxPerSec;
  near(anchorTimeAfter, anchorTimeBefore, 1e-9);
});

test('zoomAtAnchor: 플레이헤드(시간) 기준 고정', () => {
  const before = { pxPerSec: 100, scrollLeft: 100, viewportWidth: 800, duration: 20 };
  const playheadTime = 5;
  const playheadX = playheadTime * before.pxPerSec - before.scrollLeft; // 400
  const res = zoomAtAnchor({ ...before, anchorX: playheadX }, 1.5, 1, 4000);
  assert.equal(res.pxPerSec, 150);
  near((res.scrollLeft + playheadX) / res.pxPerSec, playheadTime, 1e-9);
});

test('zoomAtAnchor: 좌우 경계에서 스크롤 클램프', () => {
  const left = zoomAtAnchor({ pxPerSec: 100, scrollLeft: 0, viewportWidth: 800, duration: 20, anchorX: 0 }, 2);
  assert.equal(left.scrollLeft, 0);
  assert.equal(left.pxPerSec, 200);

  const right = zoomAtAnchor(
    { pxPerSec: 100, scrollLeft: 1200, viewportWidth: 800, duration: 20, anchorX: 800 },
    2,
  );
  assert.equal(right.pxPerSec, 200);
  near(right.scrollLeft, right.maxScrollLeft);
  assert.ok(right.scrollLeft <= right.maxScrollLeft);
});

test('zoomAtAnchor: min/max 클램프와 잘못된 factor 방어', () => {
  const atMax = zoomAtAnchor({ pxPerSec: 2000, scrollLeft: 0, viewportWidth: 800, duration: 20 }, 10, 10, 2500);
  assert.equal(atMax.pxPerSec, 2500);

  const atMin = zoomAtAnchor({ pxPerSec: 12, scrollLeft: 0, viewportWidth: 800, duration: 20 }, 0.1, 10, 2500);
  assert.equal(atMin.pxPerSec, 10);

  const invalid = zoomAtAnchor({ pxPerSec: 100, scrollLeft: 200, viewportWidth: 800, duration: 20, anchorX: 100 }, NaN);
  assert.equal(invalid.pxPerSec, 100);
  assert.equal(invalid.scrollLeft, 200);

  const zero = zoomAtAnchor({ pxPerSec: 100, scrollLeft: 200, viewportWidth: 800, duration: 20 }, 0);
  assert.equal(zero.pxPerSec, 100);
});

test('computeFitAll: 전체 맞춤 및 최소/최대 줌 클램프', () => {
  const fit = computeFitAll({ duration: 20, viewportWidth: 800 });
  near(fit.pxPerSec, 40);
  assert.equal(fit.scrollLeft, 0);
  assert.equal(fit.applied, true);

  const clampedMin = computeFitAll({ duration: 10000, viewportWidth: 800, minPxPerSec: 1, maxPxPerSec: 4000 });
  assert.equal(clampedMin.pxPerSec, 1);

  const clampedMax = computeFitAll({ duration: 0.1, viewportWidth: 800, minPxPerSec: 1, maxPxPerSec: 500 });
  assert.equal(clampedMax.pxPerSec, 500);

  const empty = computeFitAll({ duration: 0, viewportWidth: 800 }, 100);
  assert.equal(empty.applied, false);
  assert.equal(empty.pxPerSec, 100);
});

test('computeFitRange: 선택 구간 맞춤과 잘못된 구간 방어', () => {
  const fit = computeFitRange({ start: 4, end: 8, viewportWidth: 800 });
  near(fit.pxPerSec, 200);
  near(fit.scrollLeft, 800);
  assert.equal(fit.applied, true);

  for (const bad of [
    { start: NaN, end: 8 },
    { start: 8, end: 4 },
    { start: 4, end: 4 },
    { start: -1, end: 4 },
    { start: 1, end: Infinity },
  ]) {
    const res = computeFitRange({ ...bad, viewportWidth: 800 }, 123);
    assert.equal(res.applied, false);
    assert.equal(res.pxPerSec, 123);
  }
});

test('chooseTickInterval: 1/2/5 계열 자동 선택과 최소 픽셀 간격', () => {
  const intervals = [];
  for (const zoom of [1, 5, 10, 50, 100, 500, 2000]) {
    const { interval, pxSpacing } = chooseTickInterval(zoom, 30, 80);
    intervals.push(interval);
    assert.ok(pxSpacing >= 80 - 1e-9, `zoom=${zoom} spacing=${pxSpacing}`);
  }
  // 줌이 커질수록 간격은 단조 비증가
  for (let i = 1; i < intervals.length; i += 1) {
    assert.ok(intervals[i] <= intervals[i - 1] + 1e-9);
  }
  // 1/2/5 계열 mantissa 검사
  for (const iv of intervals) {
    const exp = Math.floor(Math.log10(iv));
    const mant = iv / 10 ** exp;
    const ok = [1, 2, 5].some((m) => Math.abs(mant - m) < 1e-6) || [1, 2, 5, 10].some((f) => Math.abs(iv - f / 30) < 1e-6);
    assert.ok(ok, `interval ${iv} not 1/2/5 or frame step`);
  }
  assert.ok(chooseTickInterval(1000, 30, 80).interval < chooseTickInterval(10, 30, 80).interval);
  const bad = chooseTickInterval(NaN, 30, NaN);
  assert.ok(bad.interval > 0);
  assert.equal(DEFAULT_MIN_TICK_SPACING_PX, 80);
});

test('formatRulerLabel: 시:분:초.프레임 생성과 방어', () => {
  assert.equal(formatRulerLabel(0, 30), '00:00:00.00');
  assert.equal(formatRulerLabel(1, 30), '00:00:01.00');
  assert.equal(formatRulerLabel(1 + 15 / 30, 30), '00:00:01.15');
  assert.equal(formatRulerLabel(61.5, 30), '00:01:01.15');
  assert.equal(formatRulerLabel(3661 + 29 / 30, 30), '01:01:01.29');
  assert.equal(formatRulerLabel(1, 24), '00:00:01.00');
  assert.equal(formatRulerLabel(0.5, 24), '00:00:00.12');
  assert.equal(formatRulerLabel(-5, 30), '00:00:00.00');
  assert.equal(formatRulerLabel(NaN, 30), '00:00:00.00');
  assert.equal(formatRulerLabel(1, 0), '00:00:01.00');
  assert.equal(formatRulerLabel(1, NaN), '00:00:01.00');
});

test('generateRulerTicks: 가시 범위 눈금과 라벨/x 좌표', () => {
  const ticks = generateRulerTicks({
    duration: 60,
    pxPerSec: 100,
    scrollLeft: 1000,
    viewportWidth: 800,
    fps: 30,
    minTickSpacingPx: 80,
  });
  assert.ok(ticks.length > 0);
  for (const t of ticks) {
    assert.ok(t.time >= 9.999999 && t.time <= 18.000001, `tick out of visible range: ${t.time}`);
    assert.match(t.label, /^\d{2}:\d{2}:\d{2}\.\d{2}$/);
    near(t.x, t.time * 100 - 1000);
    assert.ok(t.x >= -1e-6 && t.x <= 800 + 1e-6);
  }
  assert.ok(ticks.some((t) => t.time === 10));
  assert.ok(ticks.some((t) => t.time === 15));
});

test('generateRulerTicks: 빈 타임라인/잘못된 입력/maxTicks 제한', () => {
  assert.deepEqual(generateRulerTicks({ duration: 0, pxPerSec: 100, viewportWidth: 800 }), []);
  assert.deepEqual(generateRulerTicks({ duration: 10, pxPerSec: 100, viewportWidth: 0 }), []);
  assert.deepEqual(generateRulerTicks(), []);

  const limited = generateRulerTicks({
    duration: 1000,
    pxPerSec: 1000,
    scrollLeft: 0,
    viewportWidth: 800,
    fps: 30,
    minTickSpacingPx: 10,
    maxTicks: 5,
  });
  assert.equal(limited.length, 5);
});

test('normalizeWheelZoom: 방향/단위/앵커/방어', () => {
  const zoomIn = normalizeWheelZoom({ deltaY: -100, anchorX: 320 });
  assert.equal(zoomIn.type, 'zoom');
  assert.ok(zoomIn.factor > 1);
  assert.equal(zoomIn.anchorX, 320);

  const zoomOut = normalizeWheelZoom({ deltaY: 100 });
  assert.ok(zoomOut.factor < 1);
  assert.equal(zoomOut.anchorX, null);

  const lineMode = normalizeWheelZoom({ deltaY: -3, deltaMode: 1 });
  near(lineMode.factor, Math.exp(3 * 16 * 0.002));

  const pageMode = normalizeWheelZoom({ deltaY: -1, deltaMode: 2 }, { pageSize: 400 });
  near(pageMode.factor, Math.exp(400 * 0.002));

  const ctrl = normalizeWheelZoom({ deltaY: -10, ctrlKey: true });
  near(ctrl.factor, Math.exp(10 * 0.01));

  for (const bad of [{ deltaY: NaN }, { deltaY: Infinity }, { deltaY: 0 }, null, undefined, 'x']) {
    assert.equal(normalizeWheelZoom(bad).factor, 1);
  }
  assert.equal(normalizeWheelZoom({ deltaY: -100000 }).factor, 4, '이벤트당 배율 상한');
});

test('normalizePinchZoom: 비율/델타/숫자/방어', () => {
  const ratio = normalizePinchZoom({ scale: 2, previousScale: 1, anchorX: 100 });
  assert.equal(ratio.factor, 2);
  assert.equal(ratio.anchorX, 100);

  assert.equal(normalizePinchZoom({ deltaScale: 0.5 }).factor, 0.5);
  assert.equal(normalizePinchZoom(1.5).factor, 1.5);
  assert.equal(normalizePinchZoom({ scale: 0, previousScale: 1 }).factor, 1);
  assert.equal(normalizePinchZoom({ scale: NaN, previousScale: 1 }).factor, 1);
  assert.equal(normalizePinchZoom(-2).factor, 1);
  assert.equal(normalizePinchZoom({ scale: 1000, previousScale: 1 }).factor, 8);
  assert.equal(normalizePinchZoom(null).factor, 1);
});

test('normalizeKeyboardZoom: 키 매핑', () => {
  assert.equal(normalizeKeyboardZoom('=').action, 'in');
  assert.equal(normalizeKeyboardZoom('+').factor, ZOOM_STEP_FACTOR);
  assert.equal(normalizeKeyboardZoom({ code: 'NumpadAdd' }).action, 'in');
  assert.equal(normalizeKeyboardZoom('-').action, 'out');
  assert.equal(normalizeKeyboardZoom({ key: '_' }).action, 'out');
  assert.equal(normalizeKeyboardZoom('0').action, 'reset');
  assert.equal(normalizeKeyboardZoom('0').factor, null);
  assert.equal(normalizeKeyboardZoom('q'), null);
  assert.equal(normalizeKeyboardZoom(null), null);
  assert.equal(normalizeKeyboardZoom(''), null);
});

test('normalizeZoomInput: 이종 입력 판별', () => {
  assert.equal(normalizeZoomInput({ type: 'wheel', deltaY: -10 }).source, 'wheel');
  assert.equal(normalizeZoomInput({ deltaY: 10 }).source, 'wheel');
  assert.equal(normalizeZoomInput({ type: 'pinch', scale: 2, previousScale: 1 }).source, 'pinch');
  assert.equal(normalizeZoomInput({ scale: 1.2 }).source, 'pinch');
  assert.equal(normalizeZoomInput({ type: 'keyboard', key: '=' }).action, 'in');
  assert.equal(normalizeZoomInput('+').action, 'in');
  assert.equal(normalizeZoomInput(-100).source, 'wheel');
  assert.equal(normalizeZoomInput(null), null);
  assert.equal(normalizeZoomInput({}), null);
  assert.equal(normalizeZoomInput({ type: 'keyboard', key: 'q' }), null);
  assert.equal(normalizeZoomInput(0), null);
});

test('controller: 초기 스냅샷과 스냅샷 불변성', () => {
  const c = createTimelineZoomScroll({ duration: 20, viewportWidth: 800, pxPerSec: 100, scrollLeft: 200 });
  const s = c.snapshot();
  assert.equal(s.duration, 20);
  assert.equal(s.pxPerSec, 100);
  assert.equal(s.scrollLeft, 200);
  assert.equal(s.maxScrollLeft, 1200);
  assert.equal(s.visibleStart, 2);
  assert.equal(s.visibleEnd, 10);
  assert.equal(s.selection, null);

  s.pxPerSec = 999;
  s.scrollLeft = 999;
  assert.equal(c.snapshot().pxPerSec, 100);
  assert.equal(c.snapshot().scrollLeft, 200);
});

test('controller: zoomIn/zoomOut 단계와 min/max 클램프', () => {
  const c = createTimelineZoomScroll({ duration: 60, viewportWidth: 800, pxPerSec: 100 });
  const in1 = c.zoomIn();
  near(in1.pxPerSec, 100 * ZOOM_STEP_FACTOR);
  const out1 = c.zoomOut();
  near(out1.pxPerSec, 100);

  c.setZoom(MAX_PX_PER_SEC);
  assert.equal(c.zoomIn().pxPerSec, MAX_PX_PER_SEC);
  c.setZoom(MIN_PX_PER_SEC);
  assert.equal(c.zoomOut().pxPerSec, MIN_PX_PER_SEC);
  assert.equal(c.setZoom(NaN).pxPerSec, MIN_PX_PER_SEC);
  assert.equal(c.setZoom(-5).pxPerSec, MIN_PX_PER_SEC);
});

test('controller: 커서 앵커 줌과 플레이헤드 앵커 줌', () => {
  const c = createTimelineZoomScroll({ duration: 60, viewportWidth: 800, pxPerSec: 100, scrollLeft: 500, playhead: 12 });
  const before = c.snapshot();
  const anchorX = 300;
  const anchorTime = (before.scrollLeft + anchorX) / before.pxPerSec;
  const after = c.zoomAt(anchorX, 2);
  near((after.scrollLeft + anchorX) / after.pxPerSec, anchorTime);

  const c2 = createTimelineZoomScroll({ duration: 60, viewportWidth: 800, pxPerSec: 100, scrollLeft: 500, playhead: 8 });
  const s0 = c2.snapshot();
  const playheadX = s0.playhead * s0.pxPerSec - s0.scrollLeft;
  const s1 = c2.zoomAtPlayhead(1.5);
  near((s1.scrollLeft + playheadX) / s1.pxPerSec, 8);

  const c3 = createTimelineZoomScroll({ duration: 60, viewportWidth: 800, pxPerSec: 100, playhead: 30 });
  const s2 = c3.zoomAtPlayhead(2);
  assert.ok(s2.pxPerSec === 200);
  assert.ok(s2.scrollLeft >= 0 && s2.scrollLeft <= s2.maxScrollLeft);
});

test('controller: 스크롤 클램프와 scrollToTime', () => {
  const c = createTimelineZoomScroll({ duration: 20, viewportWidth: 800, pxPerSec: 100 });
  assert.equal(c.scrollBy(500).scrollLeft, 500);
  assert.equal(c.scrollBy(5000).scrollLeft, 1200);
  assert.equal(c.scrollBy(-99999).scrollLeft, 0);
  assert.equal(c.setScrollLeft(NaN).scrollLeft, 0);
  assert.equal(c.scrollBy(Infinity).scrollLeft, 0);

  const s = c.scrollToTime(5, 100);
  assert.equal(s.scrollLeft, 400);
  assert.equal(s.visibleStart, 4);
  assert.equal(s.visibleEnd, 12);

  const edge = c.scrollToTime(100);
  assert.equal(edge.scrollLeft, edge.maxScrollLeft);
});

test('controller: fitAll / fitSelection / fitRange', () => {
  const c = createTimelineZoomScroll({ duration: 40, viewportWidth: 800, pxPerSec: 300, scrollLeft: 1000 });
  c.setSelection({ start: 10, end: 20 });
  const fittedSel = c.fitSelection();
  near(fittedSel.pxPerSec, 80);
  near(fittedSel.scrollLeft, 800);
  near(fittedSel.visibleStart, 10);
  near(fittedSel.visibleEnd, 20);

  const fittedAll = c.fitAll();
  near(fittedAll.pxPerSec, 20);
  assert.equal(fittedAll.scrollLeft, 0);
  near(fittedAll.visibleStart, 0);
  near(fittedAll.visibleEnd, 40);

  const invalid = c.fitRange(10, 10);
  assert.equal(invalid.pxPerSec, 20);
  assert.equal(invalid.scrollLeft, 0);

  c.clearSelection();
  assert.equal(c.fitSelection().pxPerSec, 20);
});

test('controller: duration/viewport/playhead/selection 갱신 시 클램프', () => {
  const c = createTimelineZoomScroll({
    duration: 20,
    viewportWidth: 800,
    pxPerSec: 100,
    scrollLeft: 1200,
    playhead: 19,
    selection: { start: 15, end: 20 },
  });
  const shortened = c.setDuration(10);
  assert.equal(shortened.maxScrollLeft, 200);
  assert.equal(shortened.scrollLeft, 200);
  assert.equal(shortened.playhead, 10);
  assert.equal(shortened.selection, null);
});

test('controller: duration 축소 시 selection 보정', () => {
  const c = createTimelineZoomScroll({ duration: 20, pxPerSec: 100, viewportWidth: 800 });
  c.setSelection({ start: 5, end: 10 });
  c.setDuration(7);
  assert.deepEqual(c.snapshot().selection, { start: 5, end: 7 });
  c.setDuration(3);
  assert.equal(c.snapshot().selection, null);
});

test('controller: setViewportWidth/잘못된 값 무시', () => {
  const c = createTimelineZoomScroll({ duration: 20, viewportWidth: 800, pxPerSec: 100, scrollLeft: 1200 });
  const wider = c.setViewportWidth(1600);
  assert.equal(wider.maxScrollLeft, 400);
  assert.equal(wider.scrollLeft, 400);
  assert.equal(c.setViewportWidth(0).viewportWidth, 1600);
  assert.equal(c.setViewportWidth(NaN).viewportWidth, 1600);
  assert.equal(c.setPlayhead(NaN).playhead, 0);
  assert.equal(c.setDuration(NaN).duration, 20);
  assert.equal(c.setSelection({ start: 5, end: 2 }).selection, null);
});

test('controller: handleInput 휠/핀치/키보드', () => {
  const c = createTimelineZoomScroll({ duration: 60, viewportWidth: 800, pxPerSec: 100, scrollLeft: 500, playhead: 8 });
  const anchorX = 200;
  const t0 = (500 + anchorX) / 100;
  const wheeled = c.handleInput({ type: 'wheel', deltaY: -100, anchorX });
  assert.ok(wheeled.pxPerSec > 100);
  near((wheeled.scrollLeft + anchorX) / wheeled.pxPerSec, t0);

  const beforePinch = wheeled.pxPerSec;
  const pinched = c.handleInput({ type: 'pinch', scale: 1.5, previousScale: 1, anchorX });
  near(pinched.pxPerSec, beforePinch * 1.5);

  const beforeKey = c.snapshot().pxPerSec;
  const keyed = c.handleInput({ type: 'keyboard', key: '+' });
  near(keyed.pxPerSec, Math.min(MAX_PX_PER_SEC, beforeKey * ZOOM_STEP_FACTOR));

  const reset = c.handleInput('0');
  near(reset.pxPerSec, 800 / 60);
  assert.equal(reset.scrollLeft, 0);

  const unchanged = c.handleInput({ type: 'wheel', deltaY: NaN });
  assert.equal(unchanged.pxPerSec, reset.pxPerSec);
  assert.equal(c.handleInput(null).pxPerSec, reset.pxPerSec);
  assert.equal(c.handleInput({ type: 'keyboard', key: 'q' }).pxPerSec, reset.pxPerSec);
});

test('controller: getRulerTicks와 visibleRange', () => {
  const c = createTimelineZoomScroll({ duration: 30, viewportWidth: 800, pxPerSec: 100, scrollLeft: 200, fps: 24 });
  const ticks = c.getRulerTicks();
  assert.ok(ticks.length > 0);
  for (const t of ticks) {
    assert.ok(t.x >= -1e-6 && t.x <= 800 + 1e-6);
    assert.match(t.label, /^\d{2}:\d{2}:\d{2}\.\d{2}$/);
  }
  const vr = c.visibleRange();
  near(vr.start, 2);
  near(vr.end, 10);
  near(vr.duration, 8);

  const custom = c.getRulerTicks({ minTickSpacingPx: 200 });
  assert.ok(custom.length <= ticks.length);
});

test('controller: execute 명령 디스패처와 AI/API 호출', () => {
  const c = createTimelineZoomScroll({ duration: 60, viewportWidth: 800, pxPerSec: 100 });
  c.execute({ type: 'setZoom', pxPerSec: 200 });
  assert.equal(c.snapshot().pxPerSec, 200);
  c.execute({ type: 'zoomOut' });
  near(c.snapshot().pxPerSec, 200 / ZOOM_STEP_FACTOR);
  c.execute({ type: 'zoomBy', factor: 2, anchorX: 100 });
  near(c.snapshot().pxPerSec, (200 / ZOOM_STEP_FACTOR) * 2);
  c.execute({ type: 'setScrollLeft', scrollLeft: 300 });
  assert.equal(c.snapshot().scrollLeft, 300);
  c.execute({ type: 'scrollBy', dx: -100 });
  assert.equal(c.snapshot().scrollLeft, 200);
  c.execute({ type: 'scrollToTime', time: 4, anchorX: 0 });
  assert.equal(c.snapshot().scrollLeft, 4 * c.snapshot().pxPerSec);
  c.execute({ type: 'setSelection', start: 10, end: 20 });
  assert.deepEqual(c.snapshot().selection, { start: 10, end: 20 });
  c.execute({ type: 'fitSelection' });
  near(c.snapshot().visibleStart, 10);
  near(c.snapshot().visibleEnd, 20);
  c.execute({ type: 'fitAll' });
  near(c.snapshot().pxPerSec, 800 / 60);
  c.execute({ type: 'setPlayhead', time: 5 });
  assert.equal(c.snapshot().playhead, 5);
  c.execute({ type: 'setViewportWidth', width: 400 });
  assert.equal(c.snapshot().viewportWidth, 400);
  c.execute({ type: 'setDuration', duration: 30 });
  assert.equal(c.snapshot().duration, 30);
  const wheel = c.execute({ type: 'wheel', deltaY: -50, anchorX: 100 });
  assert.ok(wheel.pxPerSec > c.snapshot().pxPerSec || wheel.pxPerSec >= MIN_PX_PER_SEC);
  const ruler = c.execute({ type: 'ruler' });
  assert.ok(Array.isArray(ruler.ticks));
  const vr = c.execute({ type: 'visibleRange' });
  assert.ok(vr.visible.start >= 0);
  assert.deepEqual(c.execute({ type: 'unknown' }), c.snapshot());
  assert.deepEqual(c.execute(null), c.snapshot());
});

test('executeCommand: 컨트롤러 타입 검사', () => {
  const c = createTimelineZoomScroll({ duration: 10, viewportWidth: 800 });
  const s = executeCommand(c, { type: 'setZoom', value: 50 });
  assert.equal(s.pxPerSec, 50);
  assert.throws(() => executeCommand(null, { type: 'fitAll' }), TypeError);
  assert.throws(() => executeCommand({}, { type: 'fitAll' }), TypeError);
});

test('timelineZoomScroll 네임스페이스 노출', () => {
  assert.equal(typeof timelineZoomScroll.createTimelineZoomScroll, 'function');
  assert.equal(typeof timelineZoomScroll.zoomAtAnchor, 'function');
  assert.equal(typeof timelineZoomScroll.formatRulerLabel, 'function');
  assert.equal(timelineZoomScroll.MIN_PX_PER_SEC, 1);
  assert.equal(timelineZoomScroll.MAX_PX_PER_SEC, 4000);
});
