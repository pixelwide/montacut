import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LAYOUTS, GAIN_MIN, GAIN_MAX, PRESETS,
  createMapping, applyPreset, setOutputTerms, setTermGain, addTerm, removeTerm,
  clearOutput, lock, unlock, validateMapping, serialize, deserialize,
  snapshot, restore, reset,
} from '../src/modules/audio-channel-mapping-ui.mjs';

const terms = (s, ch) => s.outputs.find((o) => o.channel === ch).terms;

test('layouts: names and order', () => {
  assert.deepEqual([...LAYOUTS.mono], ['M']);
  assert.deepEqual([...LAYOUTS.stereo], ['L', 'R']);
  assert.deepEqual([...LAYOUTS['5.1']], ['FL', 'FR', 'FC', 'LFE', 'SL', 'SR']);
  assert.ok(Object.isFrozen(LAYOUTS));
});

test('identity presets for same layouts', () => {
  for (const name of ['mono', 'stereo', '5.1']) {
    const s = createMapping({ sourceLayout: name, outputLayout: name });
    assert.equal(s.preset, 'identity');
    assert.equal(validateMapping(s).ok, true);
    assert.deepEqual(terms(s, LAYOUTS[name][0]), [{ source: LAYOUTS[name][0], gain: 1 }]);
  }
});

test('identity rejects mismatched layouts', () => {
  assert.throws(() => createMapping({ sourceLayout: 'stereo', outputLayout: 'mono' }), { code: 'LAYOUT_MISMATCH' });
});

test('swap stereo and 5.1 pairs', () => {
  const st = applyPreset(createMapping({ sourceLayout: 'stereo', outputLayout: 'stereo' }), 'swap');
  assert.deepEqual(terms(st, 'L'), [{ source: 'R', gain: 1 }]);
  assert.deepEqual(terms(st, 'R'), [{ source: 'L', gain: 1 }]);
  const s51 = applyPreset(createMapping({ sourceLayout: '5.1', outputLayout: '5.1' }), 'swap');
  assert.deepEqual(terms(s51, 'FL'), [{ source: 'FR', gain: 1 }]);
  assert.deepEqual(terms(s51, 'SL'), [{ source: 'SR', gain: 1 }]);
  assert.deepEqual(terms(s51, 'FC'), [{ source: 'FC', gain: 1 }]);
  assert.equal(validateMapping(s51).ok, true);
});

test('left-only / right-only fill one output and warn silence', () => {
  const base = createMapping({ sourceLayout: 'stereo', outputLayout: 'stereo' });
  const left = applyPreset(base, 'left-only');
  assert.deepEqual(terms(left, 'L'), [{ source: 'L', gain: 1 }]);
  assert.deepEqual(terms(left, 'R'), []);
  const v = validateMapping(left);
  assert.equal(v.ok, true);
  assert.deepEqual(v.warnings.map((w) => w.channel), ['R']);
  assert.equal(v.warnings[0].code, 'SILENT_OUTPUT');
  const right = applyPreset(base, 'right-only');
  assert.deepEqual(terms(right, 'R'), [{ source: 'R', gain: 1 }]);
  assert.deepEqual(terms(right, 'L'), []);
});

test('mono-mix and mono-to-stereo presets', () => {
  const mix = applyPreset(createMapping({ sourceLayout: 'stereo', outputLayout: 'mono', preset: 'custom' }), 'mono-mix');
  assert.deepEqual(terms(mix, 'M'), [{ source: 'L', gain: 0.5 }, { source: 'R', gain: 0.5 }]);
  assert.equal(validateMapping(mix).ok, true);
  const up = applyPreset(createMapping({ sourceLayout: 'mono', outputLayout: 'stereo', preset: 'custom' }), 'mono-to-stereo');
  assert.deepEqual(terms(up, 'L'), [{ source: 'M', gain: 1 }]);
  assert.deepEqual(terms(up, 'R'), [{ source: 'M', gain: 1 }]);
  assert.equal(validateMapping(up).ok, true);
});

test('5.1 to stereo downmix coefficients', () => {
  const s = applyPreset(createMapping({ sourceLayout: '5.1', outputLayout: 'stereo', preset: 'custom' }), 'downmix-5.1-to-stereo');
  assert.deepEqual(terms(s, 'L'), [
    { source: 'FL', gain: 1 }, { source: 'FC', gain: 0.707 }, { source: 'SL', gain: 0.707 },
  ]);
  assert.deepEqual(terms(s, 'R'), [
    { source: 'FR', gain: 1 }, { source: 'FC', gain: 0.707 }, { source: 'SR', gain: 0.707 },
  ]);
  assert.equal(validateMapping(s).ok, true);
  for (const p of PRESETS) assert.equal(typeof p, 'string');
});

test('incompatible preset layouts rejected', () => {
  const mono = createMapping({ sourceLayout: 'mono', outputLayout: 'mono' });
  assert.throws(() => applyPreset(mono, 'swap'), { code: 'LAYOUT_MISMATCH' });
  assert.throws(() => applyPreset(mono, 'left-only'), { code: 'LAYOUT_MISMATCH' });
  assert.throws(() => applyPreset(mono, 'nope'), { code: 'UNKNOWN_PRESET' });
});

test('manual edit after preset marks custom', () => {
  let s = createMapping({ sourceLayout: 'stereo', outputLayout: 'stereo', preset: 'swap' });
  assert.equal(s.preset, 'swap');
  s = setTermGain(s, 'L', 'R', 0.25);
  assert.equal(s.preset, 'custom');
  assert.deepEqual(terms(s, 'L'), [{ source: 'R', gain: 0.25 }]);
  let t = setOutputTerms(s, 'R', [{ source: 'L', gain: 1 }]);
  assert.equal(t.preset, 'custom');
  t = addTerm(t, 'R', 'R', 0.5);
  assert.deepEqual(terms(t, 'R'), [{ source: 'L', gain: 1 }, { source: 'R', gain: 0.5 }]);
  t = removeTerm(t, 'R', 'L');
  assert.deepEqual(terms(t, 'R'), [{ source: 'R', gain: 0.5 }]);
  t = clearOutput(t, 'R');
  assert.deepEqual(terms(t, 'R'), []);
});

test('validation rejects unknown channels and clamps gains', () => {
  const s = createMapping({ sourceLayout: 'stereo', outputLayout: 'stereo' });
  assert.throws(() => setOutputTerms(s, 'L', [{ source: 'M', gain: 1 }]), { code: 'UNKNOWN_CHANNEL' });
  assert.throws(() => setOutputTerms(s, 'M', []), { code: 'UNKNOWN_CHANNEL' });
  assert.throws(() => addTerm(s, 'L', 'M', 1), { code: 'UNKNOWN_CHANNEL' });
  assert.throws(() => setTermGain(s, 'L', 'R', 1), { code: 'NOT_FOUND' });
  assert.equal(setTermGain(s, 'L', 'L', 99).outputs[0].terms[0].gain, GAIN_MAX);
  assert.equal(setTermGain(s, 'L', 'L', -5).outputs[0].terms[0].gain, GAIN_MIN);
  const bad = structuredClone(s);
  bad.outputs[0].terms = [{ source: 'M', gain: 1 }, { source: 'L', gain: 99 }];
  const v = validateMapping(bad);
  assert.equal(v.ok, false);
  assert.deepEqual(v.errors.map((e) => e.code), ['UNKNOWN_CHANNEL', 'GAIN_OUT_OF_RANGE']);
  assert.equal(setOutputTerms(s, 'L', [{ source: 'L', gain: 0 }]).outputs[0].terms[0].gain, 0);
  assert.deepEqual(validateMapping(setOutputTerms(s, 'L', [{ source: 'L', gain: 0 }])).warnings.map((w) => w.channel), ['L']);
});

test('locked clip rejects mutations, unlock restores', () => {
  const s = lock(createMapping({ sourceLayout: 'stereo', outputLayout: 'stereo' }));
  assert.equal(s.locked, true);
  for (const fn of [
    () => applyPreset(s, 'swap'),
    () => setOutputTerms(s, 'L', []),
    () => setTermGain(s, 'L', 'L', 0.5),
    () => addTerm(s, 'L', 'R', 1),
    () => removeTerm(s, 'L', 'L'),
    () => clearOutput(s, 'L'),
    () => reset(s),
  ]) assert.throws(fn, { code: 'LOCKED' });
  const u = unlock(s);
  assert.equal(u.locked, false);
  assert.equal(applyPreset(u, 'swap').preset, 'swap');
});

test('serialize / deserialize roundtrip', () => {
  const s = applyPreset(createMapping({ sourceLayout: '5.1', outputLayout: 'stereo', preset: 'custom' }), 'downmix-5.1-to-stereo');
  const edited = setTermGain(s, 'L', 'FC', 0.5);
  const back = deserialize(serialize(edited));
  assert.deepEqual(back, edited);
  assert.equal(validateMapping(back).ok, true);
  assert.throws(() => deserialize('{"sourceLayout":"nope"}'), { code: 'INVALID_STATE' });
  const raw = JSON.parse(serialize(edited));
  raw.outputs[0].terms[0].source = 'M';
  assert.throws(() => deserialize(JSON.stringify(raw)), { code: 'INVALID_STATE' });
});

test('snapshot / restore for undo and reset', () => {
  const s0 = createMapping({ sourceLayout: 'stereo', outputLayout: 'stereo' });
  const snap = snapshot(s0);
  const s1 = setTermGain(applyPreset(s0, 'swap'), 'L', 'R', 0.3);
  assert.deepEqual(restore(snap), s0);
  assert.notDeepEqual(s1, s0);
  assert.deepEqual(reset(s1), s0);
  const mismatched = createMapping({ sourceLayout: '5.1', outputLayout: 'stereo', preset: 'custom' });
  assert.deepEqual(reset(mismatched), mismatched);
  const withTerms = addTerm(mismatched, 'L', 'FL', 1);
  assert.equal(withTerms.preset, 'custom');
  assert.deepEqual(terms(reset(withTerms), 'L'), []);
  assert.deepEqual(terms(applyPreset(withTerms, 'downmix-5.1-to-stereo'), 'L').length, 3);
});
