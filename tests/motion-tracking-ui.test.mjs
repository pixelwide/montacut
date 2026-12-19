import test from 'node:test';
import assert from 'node:assert/strict';
import * as mt from '../src/modules/motion-tracking-ui.mjs';
const eq = assert.equal, deep = assert.deepEqual, thr = assert.throws;
const base = (opts = {}) => mt.createPoint(mt.createState(), { name: 'p', start: 0, end: 100, ...opts });
const addKeys = (state, id, keys) => {
  let s = state;
  for (const k of keys) s = mt.upsertKey(s, id, k).state;
  return s;
};
const undo = (r) => mt.applyInverse(r.state, r.inverse);

test('point create/rename/delete with undo and validation', () => {
  const c = base(), id = c.point.id;
  eq(c.point.name, 'p'); eq(c.point.status, 'idle');
  const r = mt.renamePoint(c.state, id, '  얼굴  ');
  eq(r.state.points[id].name, '얼굴'); eq(c.state.points[id].name, 'p');
  eq(undo(r).points[id].name, 'p');
  const d = mt.deletePoint(r.state, id);
  eq(d.state.points[id], undefined); deep(undo(d), r.state);
  eq(undo(c).points[id], undefined);
  thr(() => mt.createPoint(mt.createState(), { start: 5, end: 1 }), /invalid range/);
  thr(() => mt.createPoint(mt.createState(), { start: 0, end: 5, direction: 'sideways' }), /invalid direction/);
  thr(() => mt.createPoint(mt.createState(), { start: -1, end: 5 }), /invalid range/);
  thr(() => mt.renamePoint(c.state, id, '   '), /invalid name/);
  thr(() => mt.deletePoint(c.state, 'pt_999'), /unknown point/);
});

test('tracking range updates, resets analysis, clips failed ranges', () => {
  let { state, point } = base(); const id = point.id;
  state = mt.setTrackingRange(state, id, { start: 10, end: 80, direction: 'both' }).state;
  eq(state.points[id].direction, 'both');
  state = mt.startAnalysis(state, id).state;
  state = mt.finishAnalysis(state, id, { failedRanges: [{ start: 0, end: 20 }, { start: 70, end: 120 }] }).state;
  deep(state.points[id].failedRanges, [{ start: 10, end: 20 }, { start: 70, end: 80 }]);
  state = mt.setTrackingRange(state, id, { start: 15, end: 75 }).state;
  eq(state.points[id].status, 'idle'); eq(state.points[id].progress, 0);
  deep(state.points[id].failedRanges, [{ start: 15, end: 20 }, { start: 70, end: 75 }]);
  thr(() => mt.setTrackingRange(state, id, { start: 50, end: 10 }), /invalid range/);
  thr(() => mt.setTrackingRange(state, id, { direction: 'up' }), /invalid direction/);
});

test('analysis state machine: progress clamp, done/partial/failed/cancel', () => {
  const { state, point } = base(); const id = point.id;
  thr(() => mt.updateAnalysisProgress(state, id, 0.5), /not analyzing/);
  thr(() => mt.finishAnalysis(state, id), /not analyzing/);
  const r = mt.startAnalysis(state, id);
  eq(r.state.points[id].status, 'analyzing');
  eq(mt.updateAnalysisProgress(r.state, id, 0.4).state.points[id].progress, 0.4);
  eq(mt.updateAnalysisProgress(r.state, id, 2).state.points[id].progress, 1);
  eq(mt.updateAnalysisProgress(r.state, id, -1).state.points[id].progress, 0);
  const done = mt.finishAnalysis(r.state, id);
  eq(done.state.points[id].status, 'done'); eq(done.state.points[id].progress, 1);
  const partial = mt.finishAnalysis(mt.startAnalysis(done.state, id).state, id, {
    failedRanges: [{ start: 60, end: 80 }, { start: 20, end: 30 }],
  });
  eq(partial.state.points[id].status, 'partial');
  deep(partial.state.points[id].failedRanges, [{ start: 20, end: 30 }, { start: 60, end: 80 }]);
  const failed = mt.finishAnalysis(mt.startAnalysis(partial.state, id).state, id, { failed: true });
  eq(failed.state.points[id].status, 'failed');
  const cancelled = mt.cancelAnalysis(mt.startAnalysis(failed.state, id).state, id);
  eq(cancelled.state.points[id].status, 'idle'); eq(cancelled.state.points[id].progress, 0);
  thr(() => mt.finishAnalysis(mt.startAnalysis(state, id).state, id, {
    failedRanges: [{ start: 10, end: 5 }],
  }), /invalid failedRange/);
});

test('reanalysis keeps manual keys, drops auto keys and stale failure ranges', () => {
  let { state, point } = base(); const id = point.id;
  state = addKeys(state, id, [{ frame: 10, x: 1, y: 1 }, { frame: 20, x: 2, y: 2, manual: true }]);
  state = mt.startAnalysis(state, id).state;
  state = mt.finishAnalysis(state, id, { failedRanges: [{ start: 0, end: 10 }] }).state;
  const again = mt.startAnalysis(state, id).state;
  eq(again.points[id].status, 'analyzing');
  deep(again.points[id].keys.map((k) => [k.frame, k.manual]), [[20, true]]);
  deep(again.points[id].failedRanges, []);
});

test('key overwrite rules and validation', () => {
  let { state, point } = base(); const id = point.id;
  state = mt.upsertKey(state, id, { frame: 10, x: 1, y: 2, confidence: 0.8 }).state;
  const auto = mt.upsertKey(state, id, { frame: 10, x: 99, y: 99 });
  eq(auto.state.points[id].keys[0].x, 99);
  const manual = mt.correctKey(auto.state, id, { frame: 10, x: 5, y: 6 });
  eq(manual.state.points[id].keys[0].manual, true); eq(manual.state.points[id].keys[0].x, 5);
  const ignored = mt.upsertKey(manual.state, id, { frame: 10, x: 100, y: 100 });
  eq(ignored.state.points[id].keys[0].x, 5); eq(ignored.inverse.type, 'noop');
  deep(mt.applyInverse(ignored.state, ignored.inverse), ignored.state);
  const manual2 = mt.correctKey(manual.state, id, { frame: 10, x: 7, y: 8 });
  eq(manual2.state.points[id].keys[0].x, 7); eq(undo(manual2).points[id].keys[0].x, 5);
  const removed = mt.removeKey(manual2.state, id, 10);
  eq(removed.state.points[id].keys.length, 0); eq(undo(removed).points[id].keys.length, 1);
  thr(() => mt.upsertKey(state, id, { frame: 101, x: 0, y: 0 }), /outside range/);
  thr(() => mt.upsertKey(state, id, { frame: 5, x: 0, y: 0, confidence: 1.5 }), /invalid confidence/);
  thr(() => mt.removeKey(state, id, 55), /key not found/);
});

test('path interpolation, clamping and rejection boundaries', () => {
  let { state, point } = base(); const id = point.id;
  state = addKeys(state, id, [
    { frame: 10, x: 0, y: 0, scale: 1, rotation: 0, confidence: 0.9 },
    { frame: 20, x: 10, y: 20, scale: 2, rotation: 40, confidence: 0.3 },
  ]);
  const p = state.points[id], mid = mt.getPathAt(p, 15);
  eq(mid.x, 5); eq(mid.y, 10); eq(mid.scale, 1.5); eq(mid.rotation, 20);
  eq(mid.confidence, 0.3); eq(mid.manual, false);
  eq(mt.getPathAt(p, 10).x, 0); eq(mt.getPathAt(p, 20).x, 10);
  eq(mt.getPathAt(p, 0).x, 0); eq(mt.getPathAt(p, 0).frame, 10); // clamped to first key
  eq(mt.getPathAt(p, 200).x, 10); eq(mt.getPathAt(p, 200).frame, 20); // clamped to end/last key
  eq(mt.getPathAt(p, 200, { clamp: false }), null); // outside point range rejected
  eq(mt.getPathAt(p, 50, { clamp: false }).x, 10); // inside range, clamps to last key
  eq(mt.getPathAt({ ...p, keys: [] }, 15), null);
  state = mt.upsertKey(state, id, { frame: 30, x: 1, y: 1, scale: -5 }).state;
  eq(state.points[id].keys.at(-1).scale, 0.01);
});

test('low confidence ranges group adjacent keys and respect threshold', () => {
  let { state, point } = base(); const id = point.id;
  state = addKeys(state, id, [
    { frame: 0, x: 0, y: 0, confidence: 0.9 }, { frame: 1, x: 1, y: 1, confidence: 0.4 },
    { frame: 2, x: 2, y: 2, confidence: 0.3 }, { frame: 3, x: 3, y: 3, confidence: 0.9 },
    { frame: 5, x: 5, y: 5, confidence: 0.2 },
  ]);
  const p = state.points[id], expected = [{ start: 1, end: 2 }, { start: 5, end: 5 }];
  deep(mt.getLowConfidenceRanges(p), expected);
  deep(mt.getLowConfidenceRanges(p, 0.5), expected);
  deep(mt.getLowConfidenceRanges(p, 0.1), []);
  thr(() => mt.getLowConfidenceRanges(p, 2), /invalid threshold/);
});

test('target attach/detach/remove with deletion cleanup and undo', () => {
  let { state, point } = base(); const id = point.id;
  const c2 = mt.createPoint(state, { name: 'second', start: 0, end: 100 });
  state = c2.state; const id2 = c2.point.id;
  let a = mt.attachTarget(state, id, { targetType: 'text', targetId: 't1', offset: { x: 5, y: -3 }, linkScale: true });
  a = mt.attachTarget(a.state, id, { targetType: 'sticker', targetId: 's1', linkRotation: true });
  a = mt.attachTarget(a.state, id2, { targetType: 'text', targetId: 't1' });
  eq(a.state.points[id].targets.length, 2);
  thr(() => mt.attachTarget(a.state, id, { targetType: 'text', targetId: 't1' }), /already attached/);
  thr(() => mt.attachTarget(a.state, id, { targetType: 'blur', targetId: 'x' }), /invalid targetType/);
  const det = mt.detachTarget(a.state, id, 'sticker', 's1');
  eq(det.state.points[id].targets.length, 1); eq(undo(det).points[id].targets.length, 2);
  const rem = mt.removeTarget(a.state, 'text', 't1');
  eq(rem.removed.length, 2); eq(rem.state.points[id].targets.length, 1);
  eq(rem.state.points[id2].targets.length, 0);
  const restored = mt.applyInverse(rem.state, rem.inverse);
  eq(restored.points[id].targets.length, 2); eq(restored.points[id2].targets.length, 1);
  eq(mt.resolveTarget(rem.state.points[id], 'text', 't1', 0), null);
  thr(() => mt.detachTarget(a.state, id, 'mask', 'm1'), /not attached/);
});

test('resolveTarget applies offset and optional scale/rotation linkage', () => {
  let { state, point } = base(); const id = point.id;
  state = addKeys(state, id, [
    { frame: 0, x: 100, y: 200, scale: 1, rotation: 0, confidence: 0.9 },
    { frame: 10, x: 200, y: 300, scale: 2, rotation: 90, confidence: 0.8 },
  ]);
  state = mt.attachTarget(state, id, {
    targetType: 'sticker', targetId: 's1', offset: { x: 5, y: -5 }, linkScale: true, linkRotation: false,
  }).state;
  state = mt.attachTarget(state, id, { targetType: 'mask', targetId: 'm1', linkRotation: true }).state;
  const p = state.points[id];
  deep(mt.resolveTarget(p, 'sticker', 's1', 5), { frame: 5, x: 155, y: 245, scale: 1.5, rotation: 0, confidence: 0.8 });
  const m = mt.resolveTarget(p, 'mask', 'm1', 5);
  eq(m.scale, 1); eq(m.rotation, 45);
  eq(mt.resolveTarget(p, 'sticker', 's1', 200).x, 205);
  eq(mt.resolveTarget(p, 'sticker', 's1', 200, { clamp: false }), null);
  eq(mt.resolveTarget(p, 'text', 'missing', 5), null);
  eq(mt.resolveTarget({ ...p, keys: [] }, 'sticker', 's1', 5), null);
});

test('serialize/deserialize roundtrip preserves state and nextId', () => {
  let { state, point } = base({ name: 'face', direction: 'backward' }); const id = point.id;
  state = addKeys(state, id, [
    { frame: 0, x: 1, y: 2, scale: 1, rotation: 0, confidence: 0.9 },
    { frame: 10, x: 5, y: 6, scale: 2, rotation: 30, confidence: 0.4, manual: true },
  ]);
  state = mt.startAnalysis(state, id).state;
  state = mt.finishAnalysis(state, id, { failedRanges: [{ start: 3, end: 7 }] }).state;
  state = mt.attachTarget(state, id, { targetType: 'mask', targetId: 'm1', offset: { x: 2, y: 3 } }).state;
  const json = mt.serialize(state), back = mt.deserialize(json);
  deep(back, state); deep(mt.deserialize(JSON.parse(json)), state); assert.notEqual(back, state);
  eq(mt.createPoint(back, { name: 'next', start: 0, end: 10 }).point.id, 'pt_2');
  thr(() => mt.deserialize('{"version":99,"nextId":1,"points":{}}'), /invalid tracking state/);
  thr(() => mt.deserialize('{bad'), SyntaxError);
  const bad = JSON.parse(json); bad.points[id].keys.push({ ...bad.points[id].keys[0] });
  thr(() => mt.deserialize(bad), /duplicate key frame/);
});

test('resetState clears state and inverse restores it', () => {
  let { state, point } = base();
  state = addKeys(state, point.id, [{ frame: 1, x: 1, y: 1 }]);
  const r = mt.resetState(state);
  deep(r.state, mt.createState()); deep(mt.applyInverse(r.state, r.inverse), state);
  thr(() => mt.resetState(null), /invalid state/);
  thr(() => mt.applyInverse(state, { type: 'bogus' }), /unknown inverse/);
  thr(() => mt.applyInverse(state, null), /invalid inverse/);
});
