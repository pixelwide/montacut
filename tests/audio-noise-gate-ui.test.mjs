import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../src/modules/audio-noise-gate-ui.mjs';
const S = { thresholdDb: -40, attackMs: 0, holdMs: 100, releaseMs: 50 };
test('defaults, limits and normalization', () => {
  const d = G.normalizeSettings();
  assert.deepEqual(d, G.DEFAULTS);
  assert.equal(d.thresholdDb, -40);
  assert.equal(G.LIMITS.thresholdDb.min, -60);
  assert.equal(G.LIMITS.thresholdDb.max, 0);
  assert.deepEqual(G.normalizeSettings({ thresholdDb: 12, attackMs: -5, holdMs: 'x', releaseMs: Infinity }), {
    thresholdDb: 0, attackMs: 0, holdMs: G.DEFAULTS.holdMs, releaseMs: G.DEFAULTS.releaseMs,
  });
  assert.equal(G.normalizeSettings({ thresholdDb: -99 }).thresholdDb, -60);
  assert.equal(G.normalizeSettings({ thresholdDb: 0.5 }).thresholdDb, 0); // never exceeds 0 dB
  const base = G.applyPreset('voice');
  assert.equal(G.normalizeSettings({ attackMs: 77 }, base).attackMs, 77);
  assert.equal(G.normalizeSettings({ attackMs: 77 }, base).thresholdDb, base.thresholdDb);
  const input = { thresholdDb: 5 };
  G.normalizeSettings(input);
  assert.deepEqual(input, { thresholdDb: 5 }); // input not mutated
});

test('validateSettings reports valid and invalid fields', () => {
  assert.deepEqual(G.validateSettings(G.DEFAULTS), { ok: true, errors: [] });
  const bad = G.validateSettings({ ...G.DEFAULTS, thresholdDb: 1, releaseMs: NaN });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.errors.map((e) => e.field).sort(), ['releaseMs', 'thresholdDb']);
  assert.equal(G.validateSettings(null).ok, false);
});

test('presets voice/music/field and unknown name', () => {
  assert.deepEqual(G.PRESET_NAMES, ['voice', 'music', 'field']);
  for (const name of G.PRESET_NAMES) {
    const p = G.applyPreset(name);
    assert.equal(G.validateSettings(p).ok, true);
    assert.deepEqual(p, G.PRESETS[name]);
  }
  assert.equal(G.applyPreset(' voice ').thresholdDb, G.PRESETS.voice.thresholdDb);
  assert.throws(() => G.applyPreset('podcast'), RangeError);
  assert.throws(() => G.applyPreset(''), RangeError);
  assert.throws(() => G.applyPreset(null), RangeError);
  // base is kept for preset fields? preset overrides all four; base fills nothing else
  assert.deepEqual(G.applyPreset('music', G.applyPreset('voice')), G.PRESETS.music);
});

test('AI/API recipe applies preset name or partial object', () => {
  assert.deepEqual(G.applyRecipe(G.DEFAULTS, 'voice'), G.PRESETS.voice);
  const r = G.applyRecipe(G.DEFAULTS, { preset: 'music', thresholdDb: -30 });
  assert.equal(r.thresholdDb, -30);
  assert.equal(r.holdMs, G.PRESETS.music.holdMs);
  assert.deepEqual(G.applyRecipe(G.applyPreset('field'), { attackMs: 9 }), { ...G.PRESETS.field, attackMs: 9 });
  assert.throws(() => G.applyRecipe(G.DEFAULTS, 5), TypeError);
  assert.throws(() => G.applyRecipe(G.DEFAULTS, { preset: 'nope' }), RangeError);
});

test('serialization roundtrip and version checks', () => {
  const s = G.applyPreset('field');
  const json = G.serializeSettings(s);
  assert.equal(typeof json, 'string');
  assert.deepEqual(G.deserializeSettings(json), s);
  assert.deepEqual(G.deserializeSettings({ version: G.VERSION, ...s }), s);
  assert.throws(() => G.deserializeSettings({ version: 99, ...s }), RangeError);
  assert.throws(() => G.deserializeSettings('{bad json'), SyntaxError);
  assert.throws(() => G.deserializeSettings([1, 2]), TypeError);
});

test('dbToPosition clamps and handles non-finite values', () => {
  assert.equal(G.dbToPosition(-60), 0);
  assert.equal(G.dbToPosition(-90), 0);
  assert.equal(G.dbToPosition(0), 1);
  assert.equal(G.dbToPosition(5), 1);
  assert.equal(G.dbToPosition(-30), 0.5);
  assert.equal(G.dbToPosition(-Infinity), 0);
  assert.equal(G.dbToPosition(Infinity), 1);
  assert.equal(G.dbToPosition(NaN), 0);
  assert.equal(G.dbToPosition('x'), 0);
});
test('empty series and invalid series', () => {
  assert.deepEqual(G.simulateGate([], S), []);
  assert.deepEqual(G.summarizeGate([]), {
    frameCount: 0, openFrames: 0, holdFrames: 0, closedFrames: 0, maxGainReductionDb: 0,
  });
  assert.throws(() => G.simulateGate('nope', S), TypeError);
  assert.deepEqual(G.summarizeGate(null).frameCount, 0);
});

test('levels below threshold stay closed; boundary equality opens', () => {
  const closed = G.simulateGate([-45, -60, -40.001], S);
  for (const f of closed) {
    assert.equal(f.mode, 'closed');
    assert.equal(f.open, false);
    assert.equal(f.gainReductionDb, G.MAX_ATTENUATION_DB);
    assert.equal(f.meter.overThreshold, false);
  }
  assert.equal(closed[0].meter.levelPosition, 0.25);
  assert.equal(closed[0].meter.thresholdPosition, 1 / 3);
  const atThreshold = G.simulateGate([-40], S);
  assert.equal(atThreshold[0].mode, 'open');
  assert.equal(atThreshold[0].meter.overThreshold, true);
  assert.equal(atThreshold[0].meter.thresholdPosition, 1 / 3);
});
test('non-finite or missing levels are treated as silence', () => {
  const frames = G.simulateGate([NaN, { levelDb: -Infinity }, {}, undefined], S);
  assert.equal(frames.length, 4);
  for (const f of frames) {
    assert.equal(f.mode, 'closed');
    assert.equal(f.levelDb, -Infinity);
    assert.equal(f.meter.levelPosition, 0);
  }
});

test('attack ramps attenuation down over attackMs', () => {
  const s = { thresholdDb: -40, attackMs: 20, holdMs: 0, releaseMs: 50 };
  const frames = G.simulateGate([-20, -20, -20, -20], s, { stepMs: 10 });
  assert.deepEqual(frames.map((f) => f.gainReductionDb), [60, 30, 0, 0]);
  assert.deepEqual(frames.map((f) => f.mode), ['open', 'open', 'open', 'open']);
  assert.deepEqual(frames.map((f) => f.timeMs), [0, 10, 20, 30]);
});

test('hold keeps gate open, then release ramps attenuation to max', () => {
  const series = [-20, ...Array(20).fill(-60)];
  const frames = G.simulateGate(series, S, { stepMs: 10 });
  assert.equal(frames[0].mode, 'open');
  assert.equal(frames[1].mode, 'hold');
  assert.equal(frames[1].open, true);
  assert.equal(frames[10].mode, 'hold');
  assert.equal(frames[10].gainReductionDb, 0);
  assert.equal(frames[11].mode, 'closed'); // hold expired after 100ms
  assert.equal(frames[11].gainReductionDb, 0);
  assert.equal(frames[12].gainReductionDb, 12); // 10ms of 50ms release
  assert.equal(frames[13].gainReductionDb, 24);
  assert.equal(frames[16].gainReductionDb, 60);
  assert.equal(frames[16].open, false);
  const sum = G.summarizeGate(frames);
  assert.equal(sum.frameCount, 21);
  assert.equal(sum.openFrames, 1);
  assert.equal(sum.holdFrames, 10);
  assert.equal(sum.closedFrames, 10);
  assert.equal(sum.maxGainReductionDb, 60);
});

test('zero hold closes immediately and release starts on following frames', () => {
  const s = { thresholdDb: -40, attackMs: 0, holdMs: 0, releaseMs: 100 };
  const frames = G.simulateGate([-20, -60, -60, -60], s, { stepMs: 10 });
  assert.equal(frames[1].mode, 'closed');
  assert.equal(frames[1].gainReductionDb, 0);
  assert.equal(frames[2].gainReductionDb, 6); // 10ms of 100ms release
  assert.equal(frames[3].gainReductionDb, 12);
});

test('signal returning during hold re-opens and resets hold timer', () => {
  const frames = G.simulateGate([-20, -60, -60, -60, -20, -60], S, { stepMs: 10 });
  assert.equal(frames[1].mode, 'hold');
  assert.equal(frames[2].mode, 'hold');
  assert.equal(frames[3].mode, 'hold');
  assert.equal(frames[4].mode, 'open');
  assert.equal(frames[5].mode, 'hold'); // timer restarted, not closed
});

test('explicit timeMs and large dt leftover release', () => {
  const s = { thresholdDb: -40, attackMs: 0, holdMs: 100, releaseMs: 50 };
  const frames = G.simulateGate([
    { levelDb: -20, timeMs: 0 },
    { levelDb: -60, timeMs: 30 },
    { levelDb: -60, timeMs: 200 }, // dt 170: 100 hold expired, 70ms release -> capped at 60
  ], s);
  assert.equal(frames[1].mode, 'hold');
  assert.equal(frames[2].mode, 'closed');
  assert.equal(frames[2].gainReductionDb, 60);
  assert.deepEqual(frames.map((f) => f.timeMs), [0, 30, 200]);
});

test('numeric series default stepMs and stepMs override', () => {
  const s = { thresholdDb: -40, attackMs: 10, holdMs: 0, releaseMs: 100 };
  const frames = G.simulateGate([-20, -20], s, { stepMs: 5 });
  assert.deepEqual(frames.map((f) => f.timeMs), [0, 5]);
  assert.equal(frames[1].gainReductionDb, 30); // 5ms of 10ms attack
  const dflt = G.simulateGate([-20, -20], s);
  assert.deepEqual(dflt.map((f) => f.timeMs), [0, 10]);
  assert.equal(dflt[1].gainReductionDb, 0);
});

test('simulation is deterministic, pure and does not mutate inputs', () => {
  const series = [-20, -60, -60, -20];
  const copy = [...series];
  const settings = { ...S };
  const a = G.simulateGate(series, settings);
  const b = G.simulateGate(series, settings);
  assert.deepEqual(a, b);
  assert.deepEqual(series, copy);
  assert.deepEqual(settings, S);
  const st = G.createGateState(settings);
  const res = G.stepGate(st, { levelDb: -20, timeMs: 0 });
  assert.equal(st.mode, 'closed'); // original state untouched
  assert.equal(res.state.mode, 'open');
  assert.equal(res.view.gainReductionDb, 0); // S.attackMs is 0 -> instant open
});
