import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION, GATE_CLOSED_DB, PARAM_RANGES, PRESETS, EQ_BANDS,
  createState, clampParam, setParam, toggleBypass, applyPreset, computeResponse,
  compressorCurve, evaluateDynamics, smoothReduction,
  serializeState, deserializeState, diffState, invertChanges, applyChanges,
} from '../src/modules/audio-eq-dynamics-ui.mjs';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);

test('createState defaults to flat preset with all bands enabled', () => {
  const s = createState();
  assert.equal(s.version, SCHEMA_VERSION);
  assert.equal(s.preset, 'flat');
  assert.equal(s.eq.lowGain, 0);
  assert.equal(s.eq.midFreq, 1000);
  for (const b of EQ_BANDS) assert.equal(s.eq.bypass[b], false);
  assert.equal(s.dynamics.ratio, 4);
});

test('flat preset response is 0 dB in band on log-spaced axis', () => {
  const res = computeResponse(createState().eq, { points: 32, fMin: 300, fMax: 8000 });
  assert.equal(res.length, 32);
  assert.equal(res[0].freq, 300);
  near(res.at(-1).freq, 8000, 1e-6);
  for (let i = 0; i < res.length; i++) {
    if (i > 0) assert.ok(res[i].freq > res[i - 1].freq);
    near(res[i].gainDb, 0, 0.01);
  }
  // 20 Hz highpass cutoff is -3 dB at the endpoint.
  const edge = computeResponse(createState().eq, { points: 2, fMin: 20, fMax: 20000 });
  near(edge[0].gainDb, -3.0103, 1e-3);
  // Bypassing cut filters yields exact 0 dB everywhere.
  const flatAll = EQ_BANDS.reduce((st, b) => toggleBypass(st, b, true), createState());
  for (const p of computeResponse(flatAll.eq, { points: 16 })) near(p.gainDb, 0, 1e-6);
});

test('clampParam clamps finite values and rejects non-finite or unknown paths', () => {
  assert.equal(clampParam('eq.lowGain', 99), 12);
  assert.equal(clampParam('eq.lowGain', -99), -12);
  assert.equal(clampParam('dynamics.ratio', 0.5), 1);
  assert.throws(() => clampParam('eq.lowGain', NaN), TypeError);
  assert.throws(() => clampParam('eq.lowGain', Infinity), TypeError);
  assert.throws(() => clampParam('eq.lowGain', '3'), TypeError);
  assert.throws(() => clampParam('eq.nope', 1), RangeError);
});

test('setParam clamps by default, rejects out-of-range in strict mode, marks custom', () => {
  const s = createState();
  const clamped = setParam(s, 'eq.lowGain', 40);
  assert.equal(clamped.eq.lowGain, 12);
  assert.equal(clamped.preset, 'custom');
  assert.equal(s.eq.lowGain, 0, 'input state is immutable');
  assert.throws(() => setParam(s, 'eq.lowGain', 40, { strict: true }), RangeError);
  assert.throws(() => setParam(s, 'eq.lowGain', NaN), TypeError);
  assert.throws(() => setParam(s, 'eq.nope', 1), RangeError);
  const dyn = setParam(s, 'dynamics.threshold', -99);
  assert.equal(dyn.dynamics.threshold, -60);
  assert.equal(dyn.preset, 'flat', 'dynamics edits do not change EQ preset');
});

test('presets produce expected curves and manual edit switches to custom', () => {
  const flat = createState();
  const voice = applyPreset(flat, 'voice');
  assert.equal(voice.preset, 'voice');
  const atMid = (state, f) => computeResponse(state.eq, { points: 3, fMin: f, fMax: f * 1.0001 })[0].gainDb;
  assert.ok(atMid(voice, 2800) > 2, 'voice boosts presence');
  assert.ok(atMid(voice, 40) < -3, 'voice highpass cuts low end');

  const bass = applyPreset(flat, 'bass');
  assert.ok(atMid(bass, 60) > 2, 'bass boosts lows');

  const phone = applyPreset(flat, 'phone');
  assert.ok(atMid(phone, 1500) > 2, 'phone mid boost');
  assert.ok(atMid(phone, 60) < -6, 'phone cuts lows');
  assert.ok(atMid(phone, 10000) < -6, 'phone cuts highs');

  const radio = applyPreset(flat, 'radio');
  assert.ok(atMid(radio, 1800) > 1);

  const edited = setParam(voice, 'eq.midGain', 3);
  assert.equal(edited.preset, 'custom');
  assert.throws(() => applyPreset(flat, 'nope'), RangeError);
  for (const name of Object.keys(PRESETS)) assert.equal(applyPreset(flat, name).preset, name);
});

test('band bypass removes that band contribution and marks custom', () => {
  const s = applyPreset(createState(), 'voice');
  const before = computeResponse(s.eq, { points: 16 })[8].gainDb;
  const noMid = toggleBypass(s, 'mid');
  assert.equal(noMid.eq.bypass.mid, true);
  assert.equal(noMid.preset, 'custom');
  const after = computeResponse(noMid.eq, { points: 16 })[8].gainDb;
  assert.notEqual(before, after);
  const allBypassed = EQ_BANDS.reduce((st, b) => toggleBypass(st, b, true), s);
  for (const p of computeResponse(allBypassed.eq, { points: 8 })) near(p.gainDb, 0, 1e-6);
  const forced = toggleBypass(noMid, 'mid', false);
  assert.equal(forced.eq.bypass.mid, false);
  assert.throws(() => toggleBypass(s, 'nope'), RangeError);
});

test('computeResponse validates options and stays finite', () => {
  const eq = createState().eq;
  assert.throws(() => computeResponse(eq, { points: 1 }), RangeError);
  assert.throws(() => computeResponse(eq, { fMin: 0 }), RangeError);
  assert.throws(() => computeResponse(eq, { fMin: 100, fMax: 100 }), RangeError);
  const res = computeResponse(applyPreset(createState(), 'phone').eq, { points: 128, sampleRate: 44100 });
  assert.equal(res.length, 128);
  for (const p of res) assert.ok(Number.isFinite(p.gainDb));
});

test('compressor curve applies threshold, ratio, and makeup', () => {
  const dyn = { threshold: -20, ratio: 4, attack: 10, release: 100, makeup: 3, gateThreshold: -60, gateHold: 0 };
  const under = compressorCurve(dyn, -30);
  near(under.reductionDb, 0);
  near(under.outputDb, -27);
  const over = compressorCurve(dyn, -4);
  near(over.reductionDb, 12, 1e-9); // 16 dB over -> 12 dB reduction
  near(over.outputDb, -13, 1e-9); // -4 - 12 + 3
  const unity = compressorCurve({ ...dyn, ratio: 1, makeup: 0 }, 0);
  near(unity.reductionDb, 0);
  assert.throws(() => compressorCurve(dyn, NaN), TypeError);
});

test('noise gate opens above threshold, holds, then closes', () => {
  const dyn = { threshold: -20, ratio: 4, attack: 10, release: 100, makeup: 0, gateThreshold: -50, gateHold: 80 };
  const open = evaluateDynamics(dyn, -10);
  assert.equal(open.gateOpen, true);
  assert.equal(open.gateGainDb, 0);
  near(open.reductionDb, 7.5);

  const held = evaluateDynamics(dyn, -60, { heldMs: 40 });
  assert.equal(held.gateOpen, true, 'hold keeps gate open');
  const closed = evaluateDynamics(dyn, -60, { heldMs: 80 });
  assert.equal(closed.gateOpen, false);
  assert.equal(closed.gateGainDb, GATE_CLOSED_DB);
  near(closed.outputDb, -60 + GATE_CLOSED_DB);
});

test('smoothReduction moves toward target using attack and release', () => {
  const attack = smoothReduction(0, 10, 10, 10, 100);
  assert.ok(attack > 0 && attack < 10);
  assert.ok(smoothReduction(10, 0, 10, 10, 100) > 0, 'release eases out');
  assert.equal(smoothReduction(0, 5, 0, 10, 100), 5);
  assert.equal(smoothReduction(0, 5, 10, 0, 100), 5);
});

test('serialize/deserialize roundtrip and boundary normalization', () => {
  let s = applyPreset(createState(), 'radio');
  s = setParam(s, 'eq.midQ', 2.5);
  s = setParam(s, 'dynamics.threshold', -22);
  s = toggleBypass(s, 'highpass');
  const json = serializeState(s);
  assert.deepEqual(deserializeState(json), s);
  assert.deepEqual(deserializeState(serializeState(createState())), createState());

  const dirty = JSON.parse(json);
  dirty.eq.lowGain = 999;
  dirty.preset = 'ghost';
  dirty.eq.bypass.low = 'yes';
  const norm = deserializeState(JSON.stringify(dirty));
  assert.equal(norm.eq.lowGain, 12);
  assert.equal(norm.preset, 'custom');
  assert.equal(norm.eq.bypass.low, false);
  assert.equal(norm.eq.bypass.highpass, true);
  assert.throws(() => deserializeState(JSON.stringify({ version: 99 })), RangeError);
});

test('diff/invert/applyChanges supports undo and redo roundtrip', () => {
  const base = createState();
  const next = toggleBypass(setParam(applyPreset(base, 'voice'), 'eq.highGain', 5), 'low');
  const changes = diffState(base, next);
  assert.ok(changes.length > 0);
  assert.ok(changes.every((c) => PARAM_RANGES[c.path] || c.path.startsWith('eq.bypass.') || c.path === 'preset'));

  const undone = applyChanges(next, invertChanges(changes));
  assert.deepEqual(undone, base);
  const redone = applyChanges(undone, changes);
  assert.deepEqual(redone, next);

  const noop = diffState(base, base);
  assert.deepEqual(noop, []);
  assert.throws(() => applyChanges(base, [{ path: 'eq.nope', after: 1 }]), RangeError);
});
