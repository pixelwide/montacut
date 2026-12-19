import test from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../src/modules/adjustment-layer-ui.mjs';
const SPECS = {
  blur: { radius: { min: 0, max: 50, default: 4 } },
  echo: { mix: { min: 0, max: 1, default: 0.5 } },
};
const base = () => A.createState({ timelineDuration: 100, effectSpecs: SPECS });
const mk = (state, opts = {}) => A.createLayer(state, {
  trackId: 'adj1', start: 0, duration: 10,
  effects: [{ type: 'blur', params: { radius: 5 } }], ...opts,
});
const undo = (state, inverse) => A.applyOp(state, inverse);
test('createState defaults and validation', () => {
  const s = A.createState();
  assert.equal(s.version, A.VERSION);
  assert.equal(s.minDuration, A.MIN_DURATION);
  assert.equal(s.timelineDuration, null);
  assert.deepEqual(s.layers, []);
  assert.throws(() => A.createState({ minDuration: 0 }), RangeError);
  assert.throws(() => A.createState({ minDuration: 5, timelineDuration: 4 }), RangeError);
  assert.throws(() => A.createState({ effectSpecs: { bad: { x: { min: 2, max: 1 } } } }), RangeError);
});
test('createLayer clamps span/opacity, fills defaults, rejects overlap', () => {
  const { state, layer, inverse } = mk(base(), { start: -5, duration: 0, opacity: 3, effects: [{ type: 'blur' }, { type: 'echo', params: { mix: 9 } }] });
  assert.equal(layer.id, 'al1');
  assert.equal(layer.name, 'Adjustment 1');
  assert.equal(layer.start, 0);
  assert.equal(layer.duration, A.MIN_DURATION);
  assert.equal(layer.opacity, 1);
  assert.deepEqual(layer.effects[0].params, { radius: 4 });
  assert.deepEqual(layer.effects[1].params, { mix: 1 });
  assert.deepEqual(layer.effects.map((e) => e.id), ['fx2', 'fx3']);
  assert.equal(state.nextId, 4);
  const next = A.createLayer(state, { trackId: 'adj1', start: 1, duration: 5 });
  assert.equal(next.layer.start, 1);
  assert.throws(() => A.createLayer(state, { trackId: 'adj1', start: 0.5, duration: 2 }), RangeError);
  assert.equal(A.createLayer(state, { trackId: 'adj2', start: 0, duration: 10 }).state.layers.length, 2);
  assert.throws(() => A.createLayer(state, { trackId: 'adj1', duration: 5, effects: [{ type: 'nope' }] }), RangeError);
  assert.throws(() => A.createLayer(state, { trackId: 'adj1', duration: 5, effects: [{ type: 'blur', params: { x: 1 } }] }), RangeError);
  assert.throws(() => A.createLayer(state, { trackId: '', duration: 5 }), TypeError);
  assert.throws(() => A.createLayer(state, { trackId: 'adj1', duration: 5, opacity: NaN }), TypeError);
  assert.equal(undo(state, inverse).state.layers.length, 0);
});
test('rename, opacity, enabled, duplicate, delete and inverse', () => {
  let s = mk(base()).state;
  let r = A.renameLayer(s, 'al1', '  Top  ');
  assert.equal(r.state.layers[0].name, 'Top');
  r = A.setOpacity(r.state, 'al1', -1);
  assert.equal(r.state.layers[0].opacity, 0);
  r = A.setLayerEnabled(r.state, 'al1', false);
  assert.equal(r.state.layers[0].enabled, false);
  r = A.setLayerEnabled(r.state, 'al1', true);
  const d = A.duplicateLayer(r.state, 'al1');
  assert.equal(d.layer.id, 'al4');
  assert.equal(d.layer.name, 'Top copy');
  assert.equal(d.layer.start, 10);
  assert.deepEqual(d.layer.effects.map((e) => e.id), ['fx3']);
  assert.notEqual(d.layer.effects[0], r.state.layers[0].effects[0]);
  const del = A.deleteLayer(d.state, 'al1');
  assert.deepEqual(del.state.layers.map((l) => l.id), ['al4']);
  assert.deepEqual(undo(del.state, del.inverse).state.layers, d.state.layers);
  assert.throws(() => A.renameLayer(s, 'al1', '  '), TypeError);
  assert.throws(() => A.deleteLayer(s, 'missing'), RangeError);
});
test('move and trim clamp to bounds, min duration and timeline end', () => {
  let s = mk(base(), { start: 10, duration: 10 }).state;
  s = A.moveLayer(s, 'al1', -20).state;
  assert.equal(s.layers[0].start, 0);
  s = A.moveLayer(s, 'al1', 500).state;
  assert.equal(s.layers[0].start, 90);
  s = A.trimLayer(s, 'al1', { start: 95, duration: 5 }).state;
  assert.deepEqual([s.layers[0].start, s.layers[0].duration], [95, 5]);
  s = A.trimLayer(s, 'al1', { duration: -3 }).state;
  assert.equal(s.layers[0].duration, A.MIN_DURATION);
  const pair = A.createLayer(mk(base()).state, { trackId: 'adj1', start: 10, duration: 10 }).state;
  assert.equal(pair.layers.length, 2);
  assert.throws(() => A.moveLayer(pair, 'al1', 5), RangeError);
  assert.throws(() => A.trimLayer(pair, 'al1', { duration: 20 }), RangeError);
  assert.throws(() => A.trimLayer(pair, 'al1', {}), TypeError);
});
test('effect stack: add, duplicate types, reorder, toggle, params, remove', () => {
  let s = mk(base()).state;
  const a = A.addEffect(s, 'al1', { type: 'blur', params: { radius: 99 } });
  s = a.state;
  assert.equal(a.effect.id, 'fx3');
  assert.deepEqual(a.effect.params, { radius: 50 });
  s = A.addEffect(s, 'al1', { type: 'echo', index: 0 }).state;
  s = A.addEffect(s, 'al1', { type: 'blur', params: { radius: 1 } }).state;
  assert.deepEqual(s.layers[0].effects.map((e) => e.type), ['echo', 'blur', 'blur', 'blur']);
  s = A.reorderEffect(s, 'al1', 'fx5', 99).state;
  assert.deepEqual(s.layers[0].effects.map((e) => e.id), ['fx4', 'fx2', 'fx3', 'fx5']);
  s = A.setEffectEnabled(s, 'al1', 'fx3', false).state;
  assert.equal(s.layers[0].effects[2].enabled, false);
  s = A.setEffectParam(s, 'al1', 'fx3', 'radius', 1000).state;
  assert.equal(s.layers[0].effects[2].params.radius, 50);
  assert.throws(() => A.setEffectParam(s, 'al1', 'fx3', 'nope', 1), RangeError);
  assert.throws(() => A.setEffectParam(s, 'al1', 'fx3', 'radius', Infinity), TypeError);
  assert.throws(() => A.addEffect(s, 'al1', { type: 'echo', index: 9 }), RangeError);
  const removed = A.removeEffect(s, 'al1', 'fx3');
  assert.deepEqual(removed.state.layers[0].effects.map((e) => e.id), ['fx4', 'fx2', 'fx5']);
  assert.deepEqual(undo(removed.state, removed.inverse).state.layers, s.layers);
});
test('undo/redo inverse chain restores exact state including nextId', () => {
  const start = base();
  const steps = [];
  let s = start;
  let r = mk(s); steps.push(r.inverse); s = r.state;
  r = A.addEffect(s, 'al1', { type: 'echo' }); steps.push(r.inverse); s = r.state;
  r = A.renameLayer(s, 'al1', 'Renamed'); steps.push(r.inverse); s = r.state;
  r = A.setOpacity(s, 'al1', 0.25); steps.push(r.inverse); s = r.state;
  r = A.trimLayer(s, 'al1', { start: 3, duration: 7 }); steps.push(r.inverse); s = r.state;
  r = A.deleteLayer(s, 'al1'); steps.push(r.inverse); s = r.state;
  assert.deepEqual(s.layers, []);
  const redos = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const u = undo(s, steps[i]);
    redos.push(u.inverse);
    s = u.state;
  }
  assert.deepEqual(s, start);
  for (let i = redos.length - 1; i >= 0; i--) s = undo(s, redos[i]).state;
  assert.deepEqual(s.layers, []);
  assert.equal(s.nextId, 4);
});
test('serialize/deserialize roundtrip and validation', () => {
  let s = mk(base()).state;
  s = A.addEffect(s, 'al1', { type: 'echo', params: { mix: 0.2 } }).state;
  s = A.createLayer(s, { trackId: 'adj2', start: 20, duration: 5, name: 'B', enabled: false }).state;
  const json = A.serialize(s);
  assert.deepEqual(A.deserialize(json), s);
  assert.deepEqual(A.deserialize(A.serialize(A.deserialize(json))), s);
  const bad = JSON.parse(json); bad.version = 2;
  assert.throws(() => A.deserialize(bad), RangeError);
  const dup = JSON.parse(json); dup.layers[1].id = dup.layers[0].id;
  assert.throws(() => A.deserialize(dup), RangeError);
  const range = JSON.parse(json); range.layers[0].effects[0].params.radius = 51;
  assert.throws(() => A.deserialize(range), RangeError);
  const overlap = JSON.parse(json); overlap.layers[1].trackId = 'adj1'; overlap.layers[1].start = 0;
  assert.throws(() => A.deserialize(overlap), RangeError);
  const lowId = JSON.parse(json); lowId.nextId = 2;
  assert.throws(() => A.deserialize(lowId), RangeError);
  const span = JSON.parse(json); span.layers[0].start = 99;
  assert.throws(() => A.deserialize(span), RangeError);
});
test('resetState clears layers and inverse restores', () => {
  const s = mk(base()).state;
  const r = A.resetState(s);
  assert.deepEqual(r.state.layers, []);
  assert.equal(r.state.nextId, 1);
  assert.deepEqual(undo(r.state, r.inverse).state, s);
});
test('computeTargets applies layers bottom->top to tracks below, boundaries exclusive', () => {
  let s = base();
  s = mk(s, { trackId: 'adj2', start: 0, duration: 10 }).state;
  s = mk(s, { trackId: 'adj1', start: 0, duration: 10, effects: [{ type: 'blur', params: { radius: 7 } }, { type: 'echo' }] }).state;
  s = A.setEffectEnabled(s, 'al3', 'fx5', false).state;
  s = A.setOpacity(s, 'al1', 0.5).state;
  const timeline = {
    tracks: ['v1', 'v2', 'adj1', 'adj2'],
    clips: [
      { id: 'c1', trackId: 'v1', start: 0, duration: 10 },
      { id: 'c2', trackId: 'v2', start: 5, duration: 5 },
      { id: 'c3', trackId: 'adj1', start: 0, duration: 10 },
      { id: 'c4', trackId: 'v1', start: 10, duration: 5 },
      { id: 'cx', trackId: 'unknown', start: 0, duration: 10 },
    ],
  };
  const t5 = A.computeTargets(s, timeline, 5);
  assert.deepEqual(t5.layers.map((l) => l.layerId), ['al3', 'al1']);
  assert.equal(t5.layers[0].opacity, 1);
  assert.deepEqual(t5.layers[0].effects.map((e) => e.effectId), ['fx4']);
  assert.equal(t5.layers[1].opacity, 0.5);
  assert.deepEqual(t5.layers[1].effects.map((e) => e.effectId), ['fx2']);
  assert.deepEqual(t5.clips, [
    { clipId: 'c1', trackId: 'v1', trackIndex: 0, layerIds: ['al3', 'al1'] },
    { clipId: 'c2', trackId: 'v2', trackIndex: 1, layerIds: ['al3', 'al1'] },
    { clipId: 'c3', trackId: 'adj1', trackIndex: 2, layerIds: ['al1'] },
  ]);
  const t10 = A.computeTargets(s, timeline, 10);
  assert.deepEqual(t10.layers, []);
  assert.deepEqual(t10.clips, []);
  assert.deepEqual(A.computeTargets(s, timeline, 4).clips.map((c) => c.clipId), ['c1', 'c3']);
  assert.throws(() => A.computeTargets(s, { tracks: [], clips: [] }, NaN), TypeError);
  assert.throws(() => A.computeTargets(s, {}, 0), TypeError);
});
test('computeTargets ignores disabled layers and requires tracks below', () => {
  const s = mk(base(), { trackId: 'v1' }).state;
  const timeline = { tracks: ['v1'], clips: [{ id: 'c1', trackId: 'v1', start: 0, duration: 10 }] };
  assert.deepEqual(A.computeTargets(s, timeline, 1).clips, []);
  const above = mk(base(), { trackId: 'adj1' }).state;
  const tl2 = { tracks: ['v1', 'adj1'], clips: [{ id: 'c1', trackId: 'v1', start: 0, duration: 10 }] };
  assert.deepEqual(A.computeTargets(above, tl2, 1).clips[0].layerIds, ['al1']);
  const off = A.setLayerEnabled(above, 'al1', false).state;
  assert.deepEqual(A.computeTargets(off, tl2, 1), { time: 1, layers: [], clips: [] });
});
