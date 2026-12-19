import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FOLLOW_MODES, createFollowState, tickFollow, manualScroll, resumeFollow, setFollowMode,
  setZoom, setMarginPx, setLoop, applyFollowAction, serializeFollowState, parseFollowState,
} from '../src/modules/monta-timeline-scroll-follow-playhead-ui-prep.mjs';

const make = (over = {}) => createFollowState({
  duration: 60000, viewport: { start: 0, end: 10000 }, mode: 'continuous', zoom: 0.1, marginPx: 100, ...over,
});

test('createFollowState defaults and duration 0', () => {
  const s = createFollowState({ duration: 0 });
  assert.deepEqual(s.viewport, { start: 0, end: 0 });
  assert.equal(s.mode, 'continuous');
  assert.deepEqual(FOLLOW_MODES, ['off', 'page', 'continuous']);
  assert.deepEqual(createFollowState({ duration: 5000 }).viewport, { start: 0, end: 5000 });
});

test('off mode never scrolls', () => {
  const r = tickFollow(make({ mode: 'off' }), { playhead: 50000, now: 100 });
  assert.equal(r.scrolled, false);
  assert.deepEqual(r.viewport, { start: 0, end: 10000 });
});

test('continuous scrolls only when playhead enters margin', () => {
  const s = make(); // margin = 100px / 0.1 px/ms = 1000ms, safe zone [1000, 9000]
  const inside = tickFollow(s, { playhead: 8000, now: 0 });
  assert.equal(inside.scrolled, false);
  assert.equal(inside.state, s);
  const edge = tickFollow(s, { playhead: 9500, now: 0 });
  assert.equal(edge.scrolled, true);
  assert.equal(edge.viewport.start, 500); // playhead - width + margin
  assert.equal(edge.viewport.end, 10500);
  const back = tickFollow(edge.state, { playhead: 400, now: 1 });
  assert.equal(back.viewport.start, 0); // clamped at 0
});

test('zoom and marginPx change edge threshold', () => {
  const base = make();
  const zoomed = setZoom(base, 0.2); // margin = 500ms
  assert.equal(tickFollow(zoomed, { playhead: 9600, now: 0 }).scrolled, true);
  assert.equal(tickFollow(zoomed, { playhead: 9000, now: 0 }).scrolled, false);
  const wide = setMarginPx(base, 500); // margin = 5000ms
  const r = tickFollow(wide, { playhead: 6000, now: 0 });
  assert.equal(r.scrolled, true);
  assert.equal(r.viewport.start, 1000);
});

test('page mode jumps to playhead minus margin at edge only', () => {
  const s = make({ mode: 'page' });
  assert.equal(tickFollow(s, { playhead: 7000, now: 0 }).scrolled, false);
  const r = tickFollow(s, { playhead: 9200, now: 0 });
  assert.equal(r.scrolled, true);
  assert.deepEqual(r.viewport, { start: 8200, end: 18200 });
});

test('manual scroll pauses until resumeAfterMs then auto-resumes', () => {
  const s = make();
  const paused = manualScroll(s, { viewport: { start: 3000, end: 13000 }, at: 1000 });
  assert.equal(paused.manualPausedAt, 1000);
  const during = tickFollow(paused, { playhead: 9500, now: 2000 });
  assert.equal(during.paused, true);
  assert.equal(during.scrolled, false);
  assert.deepEqual(during.viewport, { start: 3000, end: 13000 });
  const after = tickFollow(paused, { playhead: 13000, now: 2600 });
  assert.equal(after.paused, false);
  assert.equal(after.state.manualPausedAt, null);
  assert.equal(after.scrolled, true);
  assert.equal(resumeFollow(paused).manualPausedAt, null);
  assert.equal(tickFollow(resumeFollow(paused), { playhead: 13000, now: 1100 }).scrolled, true);
});

test('loop clamps target viewport inside loop bounds', () => {
  const s = setLoop(make(), { start: 2000, end: 9000 });
  const r = tickFollow(s, { playhead: 8800, now: 0 });
  assert.deepEqual(r.viewport, { start: 2000, end: 12000 });
  assert.equal(setLoop(s, null).loop, null);
});

test('applyFollowAction runs recipe sequence and reports ticks', () => {
  let s = make({ mode: 'off' });
  s = applyFollowAction(s, { type: 'setMode', mode: 'continuous' });
  s = applyFollowAction(s, { type: 'setMargin', marginPx: 200 });
  s = applyFollowAction(s, { type: 'setZoom', zoom: 0.2 });
  const t = applyFollowAction(s, { type: 'tick', playhead: 9400, now: 0 });
  assert.equal(t.scrolled, true);
  assert.equal(t.viewport.start, 400);
  const p = applyFollowAction(t.state, { type: 'manualScroll', viewport: { start: 0, end: 10000 }, at: 10 });
  assert.equal(p.manualPausedAt, 10);
  const r = applyFollowAction(p, { type: 'resume' });
  assert.equal(r.manualPausedAt, null);
  assert.equal(applyFollowAction(r, { type: 'setLoop', loop: { start: 0, end: 50000 } }).loop.end, 50000);
  assert.equal(setFollowMode(r, 'off').mode, 'off');
});

test('serialize/parse roundtrip and version guard', () => {
  const s = manualScroll(setLoop(make(), { start: 0, end: 30000 }), {
    viewport: { start: 100, end: 10100 }, at: 50,
  });
  const json = serializeFollowState(s);
  const parsed = parseFollowState(json);
  assert.deepEqual(parsed, s);
  assert.notEqual(parsed.viewport, s.viewport);
  assert.equal(serializeFollowState(parsed), json);
  assert.throws(() => parseFollowState(JSON.stringify({ ...s, version: 2 })), RangeError);
  assert.throws(() => parseFollowState('{'), SyntaxError);
  assert.throws(() => parseFollowState(123), TypeError);
  assert.throws(() => parseFollowState(JSON.stringify({ ...s, version: 1, mode: 'warp' })), TypeError);
});

test('invalid inputs are rejected', () => {
  assert.throws(() => createFollowState({ duration: -1 }), RangeError);
  assert.throws(() => createFollowState({ duration: 1000, viewport: { start: 0, end: 2000 } }), RangeError);
  assert.throws(() => make({ mode: 'center' }), TypeError);
  assert.throws(() => make({ zoom: 0 }), RangeError);
  assert.throws(() => make({ marginPx: -1 }), RangeError);
  assert.throws(() => make({ resumeAfterMs: -5 }), RangeError);
  assert.throws(() => make({ loop: { start: 5, end: 5 } }), RangeError);
  assert.throws(() => tickFollow(make(), { playhead: 70000, now: 0 }), RangeError);
  assert.throws(() => tickFollow(make(), { playhead: NaN, now: 0 }), TypeError);
  assert.throws(() => tickFollow(make({ manualPausedAt: 100 }), { playhead: 0, now: 50 }), RangeError);
  assert.throws(() => manualScroll(make(), { viewport: { start: 0, end: 1000 }, at: -1 }), RangeError);
  assert.throws(() => applyFollowAction(make(), { type: 'nope' }), TypeError);
  assert.throws(() => setZoom(make(), Infinity), TypeError);
  assert.throws(() => tickFollow(null, { playhead: 0, now: 0 }), TypeError);
});
