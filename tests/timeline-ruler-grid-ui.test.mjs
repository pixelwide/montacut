import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_STATE, STATE_VERSION, createState, clampPps, setZoom, rulerCandidates,
  chooseMajorInterval, computeSubdivisions, labelsFit, timeToPixel, pixelToTime,
  formatTime, buildTicks, setGridVisible, setGridEmphasis,
  serializeState, deserializeState,
} from '../src/modules/timeline-ruler-grid-ui.mjs';

const approx = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);

test('createState applies defaults and clamps zoom/fps/grid', () => {
  const s = createState();
  assert.deepEqual(s, createState(DEFAULT_STATE));
  assert.equal(s.version, STATE_VERSION);
  assert.equal(s.pps, 40);
  assert.equal(s.fps, 30);
  assert.deepEqual(s.grid, { visible: true, emphasisEvery: 4 });
  assert.equal(createState({ pps: 999999 }).pps, s.maxPps);
  assert.equal(createState({ pps: 0 }).pps, s.minPps);
  assert.equal(createState({ fps: 0 }).fps, 1);
  assert.equal(createState({ grid: { emphasisEvery: 999 } }).grid.emphasisEvery, 64);
  assert.equal(createState({ grid: { visible: 'yes' } }).grid.visible, true);
});

test('clampPps and setZoom handle bounds and invalid input immutably', () => {
  const s = createState({ pps: 100 });
  assert.equal(clampPps(-5, s), s.minPps);
  assert.equal(clampPps(1e9, s), s.maxPps);
  assert.equal(clampPps(NaN, s), 100);
  const zoomed = setZoom(s, 500);
  assert.equal(zoomed.pps, 500);
  assert.equal(s.pps, 100);
  assert.equal(setZoom(s, 1e9).pps, s.maxPps);
});

test('rulerCandidates yields ordered frame, second, minute candidates', () => {
  const list = rulerCandidates(30);
  assert.equal(list[0].unit, 'frame');
  assert.equal(list[0].frames, 1);
  approx(list[0].seconds, 1 / 30);
  assert.ok(list.some((c) => c.unit === 'second' && c.seconds === 1));
  assert.ok(list.some((c) => c.unit === 'minute' && c.seconds === 60));
  for (let i = 1; i < list.length; i++) assert.ok(list[i].seconds > list[i - 1].seconds);
  assert.equal(rulerCandidates(1)[0].unit, 'frame');
});

test('chooseMajorInterval picks coarser intervals at low zoom and finer at high zoom', () => {
  const s = createState();
  const low = chooseMajorInterval(4, s);
  const mid = chooseMajorInterval(40, s);
  const high = chooseMajorInterval(2400, s);
  assert.ok(low.seconds > mid.seconds && mid.seconds > high.seconds);
  assert.equal(low.unit, 'second');
  assert.equal(low.seconds, 30);
  assert.equal(chooseMajorInterval(0.1, createState({ minPps: 0.01 })).unit, 'minute');
  assert.equal(high.unit, 'frame');
  assert.equal(high.frames, 1);
  assert.ok(low.seconds * 4 >= s.minMajorPx);
  assert.ok(mid.seconds * 40 >= s.minMajorPx);
  assert.equal(chooseMajorInterval(1e9, s).seconds, 1 / s.fps);
  assert.equal(chooseMajorInterval(NaN, s).seconds, mid.seconds);
});

test('computeSubdivisions divides major interval cleanly and respects minMinorPx', () => {
  const s = createState();
  const major = chooseMajorInterval(100, s);
  const sub = computeSubdivisions(major.seconds, 100, s);
  assert.ok(sub.count >= 1);
  assert.equal(Math.round(major.seconds * s.fps) % sub.count, 0);
  approx(sub.minorSeconds * sub.count, major.seconds);
  assert.ok(sub.minorSeconds * 100 >= s.minMinorPx);
  const coarse = computeSubdivisions(1, 5, s);
  assert.equal(coarse.count, 1);
  assert.equal(coarse.minorSeconds, 1);
  const frame = computeSubdivisions(5 / 30, 2400, s);
  assert.equal(frame.count, 5);
  approx(frame.minorSeconds, 1 / 30);
});

test('labelsFit detects label overlap threshold', () => {
  assert.equal(labelsFit(1, 64, 64), true);
  assert.equal(labelsFit(1, 63.9, 64), false);
  assert.equal(labelsFit(-2, 100, 64), true);
  assert.equal(labelsFit(NaN, 100, 64), false);
  assert.equal(labelsFit(1, 10, 0), true);
});

test('timeToPixel and pixelToTime are inverses including negatives and zero zoom', () => {
  assert.equal(timeToPixel(2.5, 40), 100);
  assert.equal(pixelToTime(100, 40), 2.5);
  assert.equal(timeToPixel(-3, 40), -120);
  assert.equal(pixelToTime(-120, 40), -3);
  approx(pixelToTime(timeToPixel(12.345, 137), 137), 12.345);
  assert.equal(timeToPixel(NaN, 40), 0);
  assert.equal(pixelToTime(100, 0), 0);
  assert.equal(timeToPixel(5, -10), 0);
});

test('formatTime handles frames, minutes, negatives and invalid input', () => {
  assert.equal(formatTime(0, 30), '0:00:00');
  assert.equal(formatTime(1.5, 30), '0:01:15');
  assert.equal(formatTime(61, 30), '1:01:00');
  assert.equal(formatTime(-0.5, 30), '-0:00:15');
  assert.equal(formatTime(NaN, 30), '0:00:00');
});

test('buildTicks produces ordered ticks within range with major/minor kinds', () => {
  const s = createState({ pps: 100 });
  const out = buildTicks(s, { startSeconds: 0, endSeconds: 4 });
  assert.ok(out.ticks.length > 0);
  assert.equal(out.majorUnit, 'second');
  assert.ok(out.majorIntervalSeconds * s.pps >= s.minMajorPx);
  approx(out.minorIntervalSeconds * out.subdivisions, out.majorIntervalSeconds);
  let prev = -Infinity;
  for (const tick of out.ticks) {
    assert.ok(tick.time >= 0 && tick.time <= 4);
    assert.ok(tick.time > prev);
    prev = tick.time;
    approx(tick.pixel, tick.time * s.pps);
    assert.ok(tick.kind === 'major' || tick.kind === 'minor');
    if (tick.kind === 'minor') {
      assert.equal(tick.label, null);
      assert.equal(tick.emphasis, false);
      assert.equal(tick.majorIndex, null);
    }
  }
  const majors = out.ticks.filter((t) => t.kind === 'major');
  assert.ok(majors.some((t) => t.label !== null));
  assert.ok(majors.some((t) => t.emphasis === true));
});

test('buildTicks skips labels when minLabelPx exceeds major spacing', () => {
  const s = createState({ pps: 100, minMajorPx: 80, minLabelPx: 160 });
  const out = buildTicks(s, { startSeconds: 0, endSeconds: 12 });
  assert.ok(out.labelEvery >= 2);
  const labelled = out.ticks.filter((t) => t.label !== null);
  for (let i = 1; i < labelled.length; i++) {
    assert.ok((labelled[i].time - labelled[i - 1].time) * s.pps >= s.minLabelPx - 1e-6);
  }
});

test('buildTicks handles zero-length and inverted ranges without looping', () => {
  const s = createState();
  assert.deepEqual(buildTicks(s, { startSeconds: 3, endSeconds: 3 }).ticks, []);
  assert.deepEqual(buildTicks(s, { startSeconds: 5, endSeconds: 2 }).ticks, []);
  assert.deepEqual(buildTicks(s, {}).ticks, []);
});

test('buildTicks supports negative time and caps tick count', () => {
  const s = createState({ pps: 100 });
  const out = buildTicks(s, { startSeconds: -3, endSeconds: 1 });
  const negatives = out.ticks.filter((t) => t.time < 0);
  assert.ok(negatives.length > 0);
  assert.ok(negatives.some((t) => typeof t.label === 'string' && t.label.startsWith('-')));
  assert.equal(out.ticks[0].time >= -3, true);
  const capped = buildTicks(s, { startSeconds: 0, endSeconds: 10000, maxTicks: 25 });
  assert.equal(capped.ticks.length, 25);
});

test('grid visibility and emphasis state update immutably and affect ticks', () => {
  const s = createState({ pps: 100 });
  const hidden = setGridVisible(s, false);
  assert.equal(hidden.grid.visible, false);
  assert.equal(s.grid.visible, true);
  const hiddenTicks = buildTicks(hidden, { startSeconds: 0, endSeconds: 8 });
  assert.equal(hiddenTicks.gridVisible, false);
  assert.ok(hiddenTicks.ticks.every((t) => t.emphasis === false));
  const emphasized = setGridEmphasis(s, 2);
  assert.equal(emphasized.grid.emphasisEvery, 2);
  assert.equal(s.grid.emphasisEvery, 4);
  const out = buildTicks(emphasized, { startSeconds: 0, endSeconds: 8 });
  assert.equal(out.emphasisIntervalSeconds, out.majorIntervalSeconds * 2);
  assert.ok(out.ticks.some((t) => t.emphasis === true));
  assert.equal(setGridEmphasis(s, 0).grid.emphasisEvery, 1);
  assert.equal(setGridEmphasis(s, 999).grid.emphasisEvery, 64);
});

test('serializeState/deserializeState round-trips and normalizes bad input', () => {
  const s = createState({ pps: 123.5, fps: 24, grid: { visible: false, emphasisEvery: 3 } });
  const json = serializeState(s);
  assert.equal(typeof json, 'string');
  const restored = deserializeState(json);
  assert.deepEqual(restored, s);
  assert.deepEqual(deserializeState(JSON.parse(json)), s);
  assert.deepEqual(deserializeState('{bad json'), createState());
  assert.deepEqual(deserializeState(null), createState());
  assert.deepEqual(deserializeState({ pps: 'x' }), createState());
  assert.equal(deserializeState({ pps: 99999 }).pps, DEFAULT_STATE.maxPps);
});
