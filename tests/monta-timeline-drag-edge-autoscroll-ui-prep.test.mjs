import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG, createState, edgeVelocity, step, cancelDrag,
  serializeState, deserializeState, run, runRecipe,
} from '../src/modules/monta-timeline-drag-edge-autoscroll-ui-prep.mjs';

const viewport = { width: 1000, height: 400 };
const make = (over = {}) => createState({
  config: { edgeWidth: 40, maxSpeed: 400, pixelsPerSecond: 100, trackHeight: 20, ...(over.config ?? {}) },
  viewport: over.viewport ?? viewport,
  scroll: over.scroll ?? { x: 100, y: 40, maxX: 1000, maxY: 200 },
  drag: over.drag ?? { time: 2, track: 3 },
});
const edge = (x, y, vp = viewport, cfg = make().config) => edgeVelocity({ pointerX: x, pointerY: y, viewport: vp, config: cfg });
test('default config and center has zero velocity', () => {
  assert.equal(DEFAULT_CONFIG.edgeWidth, 48);
  const v = edgeVelocity({ pointerX: 500, pointerY: 200, viewport, config: DEFAULT_CONFIG });
  assert.deepEqual(v, { vx: 0, vy: 0, directions: { horizontal: 'none', vertical: 'none' } });
});
test('edge direction and distance-proportional clamped speed', () => {
  const cfg = { edgeWidth: 40, maxSpeed: 400, pixelsPerSecond: 100, trackHeight: 20 };
  const left = edge(10, 200, viewport, cfg);
  assert.equal(left.vx, -300);
  assert.equal(left.directions.horizontal, 'left');
  const right = edge(990, 200, viewport, cfg);
  assert.equal(right.vx, 300);
  assert.equal(right.directions.horizontal, 'right');
  const top = edge(500, 0, viewport, cfg);
  assert.equal(top.vy, -400);
  assert.equal(top.directions.vertical, 'up');
  const bottom = edge(500, 400, viewport, cfg);
  assert.equal(bottom.vy, 400);
  assert.equal(bottom.directions.vertical, 'down');
  const beyond = edge(5000, -50, viewport, cfg);
  assert.equal(beyond.vx, 400);
  assert.equal(beyond.vy, -400);
});
test('overlapping edge zones in narrow viewport pick nearest side', () => {
  const vp = { width: 60, height: 200 };
  const cfg = { edgeWidth: 40, maxSpeed: 400, pixelsPerSecond: 100, trackHeight: 20 };
  assert.equal(edge(29, 100, vp, cfg).directions.horizontal, 'left');
  assert.equal(edge(31, 100, vp, cfg).directions.horizontal, 'right');
});
test('invalid inputs are rejected', () => {
  assert.throws(() => make({ config: { edgeWidth: -1 } }), RangeError);
  assert.throws(() => make({ config: { edgeWidth: 0 } }), RangeError);
  assert.throws(() => make({ config: { maxSpeed: NaN } }), RangeError);
  assert.throws(() => make({ viewport: { width: 0, height: 100 } }), RangeError);
  assert.throws(() => make({ drag: { time: NaN, track: 0 } }), RangeError);
  assert.throws(() => make({ drag: { time: 0, track: -1 } }), RangeError);
  assert.throws(() => make({ scroll: { x: 999, y: 0, maxX: 10, maxY: 0 } }), RangeError);
  const s = make();
  assert.throws(() => edgeVelocity({ pointerX: NaN, pointerY: 0, viewport, config: s.config }), RangeError);
  assert.throws(() => step(s, { pointerX: 0, pointerY: 0, dtMs: -1 }), RangeError);
  assert.throws(() => step(s, { pointerX: Infinity, pointerY: 0, dtMs: 1 }), RangeError);
  assert.throws(() => run(s, { op: 'nope' }), RangeError);
});
test('horizontal scroll adjusts dragged time', () => {
  const s = make();
  const right = step(s, { pointerX: 990, pointerY: 200, dtMs: 100 });
  assert.equal(right.state.scroll.x, 130);
  assert.equal(right.command.type, 'drag-adjust');
  assert.equal(right.command.deltaTime, 0.3);
  assert.equal(right.command.time, 2.3);
  assert.equal(right.state.drag.track, 3);
  assert.deepEqual(right.command.directions, { horizontal: 'right', vertical: 'none' });
  const left = step(s, { pointerX: 0, pointerY: 200, dtMs: 100 });
  assert.equal(left.state.scroll.x, 60);
  assert.equal(left.command.deltaTime, -0.4);
  assert.equal(left.command.time, 1.6);
});
test('vertical scroll adjusts dragged track', () => {
  const s = make();
  const up = step(s, { pointerX: 500, pointerY: 0, dtMs: 50 });
  assert.equal(up.state.scroll.y, 20);
  assert.equal(up.command.deltaTrack, -1);
  assert.equal(up.command.track, 2);
  assert.equal(up.command.directions.vertical, 'up');
  const down = step(s, { pointerX: 500, pointerY: 400, dtMs: 50 });
  assert.equal(down.state.scroll.y, 60);
  assert.equal(down.command.track, 4);
  assert.equal(down.command.directions.vertical, 'down');
});
test('scroll stops at start and end limits', () => {
  const atStart = make({ scroll: { x: 0, y: 0, maxX: 500, maxY: 100 } });
  const r1 = step(atStart, { pointerX: 0, pointerY: 0, dtMs: 100 });
  assert.deepEqual([r1.state.scroll.x, r1.state.scroll.y, r1.command], [0, 0, null]);
  assert.deepEqual(r1.stopped, { x: true, y: true });
  const atEnd = make({ scroll: { x: 500, y: 100, maxX: 500, maxY: 100 } });
  const r2 = step(atEnd, { pointerX: 1000, pointerY: 400, dtMs: 100 });
  assert.deepEqual([r2.state.scroll.x, r2.state.scroll.y, r2.command], [500, 100, null]);
  assert.deepEqual(r2.stopped, { x: true, y: true });
});
test('cancel restores drag and scroll origin', () => {
  const s = make();
  const moved = step(s, { pointerX: 990, pointerY: 400, dtMs: 100 }).state;
  const cancelled = cancelDrag(moved);
  assert.deepEqual(cancelled.command, {
    type: 'drag-restore', time: 2, track: 3, scrollX: 100, scrollY: 40,
  });
  assert.equal(cancelled.state.drag.time, 2);
  assert.equal(cancelled.state.drag.track, 3);
  assert.equal(cancelled.state.drag.active, false);
  assert.deepEqual(cancelled.state.scroll, { x: 100, y: 40, maxX: 1000, maxY: 200 });
});
test('serialization round-trips state and rejects corrupt payloads', () => {
  const s = step(make(), { pointerX: 990, pointerY: 400, dtMs: 100 }).state;
  const json = serializeState(s);
  const restored = deserializeState(json);
  assert.deepEqual(restored, s);
  assert.deepEqual(cancelDrag(restored).state, cancelDrag(s).state);
  assert.throws(() => deserializeState('{bad'), RangeError);
  assert.throws(() => deserializeState('null'), RangeError);
  const corrupt = { ...s, drag: { ...s.drag, time: null } };
  assert.throws(() => deserializeState(JSON.stringify(corrupt)), RangeError);
  const badOrigin = { ...s, drag: { ...s.drag, origin: { ...s.drag.origin, scrollX: -5 } } };
  assert.throws(() => deserializeState(JSON.stringify(badOrigin)), RangeError);
});
test('run and runRecipe accept JSON-serializable instructions', () => {
  const s = make();
  const recipe = JSON.parse(JSON.stringify([
    { op: 'step', pointerX: 990, pointerY: 200, dtMs: 100 },
    { op: 'step', pointerX: 500, pointerY: 0, dtMs: 50 },
    { op: 'cancel' },
  ]));
  const result = runRecipe(s, recipe);
  assert.deepEqual(result.commands.map((c) => c.type), ['drag-adjust', 'drag-adjust', 'drag-restore']);
  assert.deepEqual(result.state, cancelDrag(make()).state);
  const edgeRun = run(s, { op: 'edge', pointerX: 990, pointerY: 200 });
  assert.equal(edgeRun.velocity.vx, 300);
  assert.equal(typeof run(s, { op: 'serialize' }).json, 'string');
  assert.throws(() => runRecipe(s, { op: 'cancel' }), RangeError);
});
