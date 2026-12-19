import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_PEAK_CLIP_CONFIG,
  ENTITY_KIND,
  PEAK_CLIP_API_VERSION,
  PEAK_CLIP_STATE_VERSION,
  applyPeakClipRecipe,
  clearClipWarning,
  createPeakClipState,
  dbToMeterPosition,
  deserializePeakClipState,
  ensurePeakClipTrack,
  getPeakClipView,
  normalizePeakClipConfig,
  processPeakClipFrame,
  readClipWarning,
  readPeakHold,
  resetPeakClipState,
  sanitizePeakDb,
  serializePeakClipState,
  stepClipWarning,
  stepPeakHold,
  updatePeakClipState,
} from '../src/modules/audio-meter-peak-clip.mjs';

const approx = (actual, expected, epsilon = 1e-9) => {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
};

test('module exposes version, entity kinds and default config', () => {
  assert.equal(PEAK_CLIP_API_VERSION, 1);
  assert.equal(PEAK_CLIP_STATE_VERSION, 1);
  assert.deepEqual(ENTITY_KIND, { TRACK: 'track', MASTER: 'master' });
  assert.equal(DEFAULT_PEAK_CLIP_CONFIG.minDb, -60);
  assert.equal(DEFAULT_PEAK_CLIP_CONFIG.maxDb, 0);
  assert.equal(DEFAULT_PEAK_CLIP_CONFIG.clipThresholdDb, -0.1);
  assert.equal(DEFAULT_PEAK_CLIP_CONFIG.peakHoldMs, 1500);
  assert.equal(DEFAULT_PEAK_CLIP_CONFIG.peakDecayDbPerSec, 24);
  assert.equal(DEFAULT_PEAK_CLIP_CONFIG.clipHoldMs, 1500);
});

test('normalizePeakClipConfig merges defaults and validates ranges', () => {
  const cfg = normalizePeakClipConfig({ peakHoldMs: 500, clipHoldMs: 0 });
  assert.equal(cfg.peakHoldMs, 500);
  assert.equal(cfg.clipHoldMs, 0);
  assert.equal(cfg.minDb, -60);
  assert.ok(Object.isFrozen(cfg));

  assert.throws(() => normalizePeakClipConfig(null), TypeError);
  assert.throws(() => normalizePeakClipConfig([]), TypeError);
  assert.throws(() => normalizePeakClipConfig({ minDb: 0, maxDb: 0 }), RangeError);
  assert.throws(() => normalizePeakClipConfig({ clipThresholdDb: 1 }), RangeError);
  assert.throws(() => normalizePeakClipConfig({ clipThresholdDb: -100 }), RangeError);
  assert.throws(() => normalizePeakClipConfig({ peakHoldMs: -1 }), RangeError);
  assert.throws(() => normalizePeakClipConfig({ peakDecayDbPerSec: 0 }), RangeError);
  assert.throws(() => normalizePeakClipConfig({ clipHoldMs: Infinity }), TypeError);
});

test('sanitizePeakDb defends against -Infinity, NaN and out-of-range values', () => {
  assert.equal(sanitizePeakDb(-Infinity), -60);
  assert.equal(sanitizePeakDb(Number.NaN), -60);
  assert.equal(sanitizePeakDb(undefined), -60);
  assert.equal(sanitizePeakDb(null), -60);
  assert.equal(sanitizePeakDb('loud'), -60);
  assert.equal(sanitizePeakDb(-999), -60);
  assert.equal(sanitizePeakDb(-12.5), -12.5);
  assert.equal(sanitizePeakDb(0), 0);
  assert.equal(Object.is(sanitizePeakDb(-0), -0), false);
  assert.equal(sanitizePeakDb(Infinity), 0);
  assert.equal(sanitizePeakDb(3), 0);
  assert.equal(sanitizePeakDb(-12.5, { minDb: -30, maxDb: 6 }), -12.5);
  assert.equal(sanitizePeakDb(12, { minDb: -30, maxDb: 6 }), 6);
});

test('dbToMeterPosition maps dBFS linearly into 0..1', () => {
  assert.equal(dbToMeterPosition(-Infinity), 0);
  assert.equal(dbToMeterPosition(Number.NaN), 0);
  assert.equal(dbToMeterPosition(-60), 0);
  approx(dbToMeterPosition(-30), 0.5);
  approx(dbToMeterPosition(-12), 0.8);
  assert.equal(dbToMeterPosition(0), 1);
  assert.equal(dbToMeterPosition(Infinity), 1);
  assert.equal(dbToMeterPosition(5), 1);
});

test('stepPeakHold anchors, holds, decays and never double-decays on sparse updates', () => {
  const cfg = { peakHoldMs: 1000, peakDecayDbPerSec: 20 };
  let hold = stepPeakHold(null, -Infinity, 0, cfg);
  assert.deepEqual(hold, { peakDb: -60, setAtMs: null });

  hold = stepPeakHold(null, -6, 0, cfg);
  assert.deepEqual(hold, { peakDb: -6, setAtMs: 0 });

  // Inside hold window: anchor is unchanged even for lower input.
  hold = stepPeakHold(hold, -20, 500, cfg);
  assert.deepEqual(hold, { peakDb: -6, setAtMs: 0 });

  let view = readPeakHold(hold, -20, 500, cfg);
  assert.equal(view.peakHoldDb, -6);
  assert.equal(view.holdActive, true);
  assert.equal(view.holdRemainingMs, 500);
  assert.equal(view.decaying, false);

  // After expiry: linear decay at 20 dB/s (0.5s after expiry => -10 dB).
  view = readPeakHold(hold, -30, 1500, cfg);
  approx(view.peakHoldDb, -16);
  assert.equal(view.holdActive, false);
  assert.equal(view.holdRemainingMs, 0);
  assert.equal(view.decaying, true);

  // Sparse update at 1500 must not apply the decay twice later.
  hold = stepPeakHold(hold, -30, 1500, cfg);
  view = readPeakHold(hold, -30, 2000, cfg);
  approx(view.peakHoldDb, -26);

  // Marker never drops below the current live peak.
  view = readPeakHold(hold, -20, 2000, cfg);
  assert.equal(view.peakHoldDb, -20);

  // A new higher peak re-anchors and restarts the hold window.
  hold = stepPeakHold(hold, -10, 2000, cfg);
  assert.deepEqual(hold, { peakDb: -10, setAtMs: 2000 });
  view = readPeakHold(hold, -20, 2500, cfg);
  assert.equal(view.peakHoldDb, -10);
  assert.equal(view.holdRemainingMs, 500);
});

test('readPeakHold clamps at minDb and ignores NaN/-Infinity as peak input', () => {
  const cfg = { peakHoldMs: 500, peakDecayDbPerSec: 100 };
  let hold = stepPeakHold(null, -6, 0, cfg);
  hold = stepPeakHold(hold, Number.NaN, 1000, cfg);
  const view = readPeakHold(hold, Number.NaN, 5000, cfg);
  assert.equal(view.peakHoldDb, -60);
  assert.equal(view.peakHoldPosition, 0);
  assert.equal(view.decaying, true);

  const empty = readPeakHold(null, -Infinity, 0, cfg);
  assert.equal(empty.peakHoldDb, -60);
  assert.equal(empty.holdActive, false);
  assert.equal(empty.holdUntilMs, null);

  assert.throws(() => stepPeakHold(null, -6, -1), RangeError);
  assert.throws(() => stepPeakHold(null, -6, Number.NaN), TypeError);
  assert.throws(() => stepPeakHold({ peakDb: -6, setAtMs: null }, -6, 0), RangeError);
});

test('stepClipWarning latches near 0 dBFS and releases after clipHoldMs', () => {
  const cfg = { clipThresholdDb: -0.1, clipHoldMs: 1500 };
  let latch = stepClipWarning(null, -0.2, 0, cfg);
  assert.deepEqual(latch, { clipUntilMs: null, lastClipAtMs: null, clipPeakDb: null });
  assert.equal(readClipWarning(latch, 0, cfg).clipping, false);

  latch = stepClipWarning(latch, -0.1, 100, cfg);
  assert.equal(latch.clipUntilMs, 1600);
  assert.equal(latch.lastClipAtMs, 100);
  assert.equal(latch.clipPeakDb, -0.1);

  let view = readClipWarning(latch, 100, cfg);
  assert.equal(view.clipping, true);
  assert.equal(view.clipRemainingMs, 1500);

  view = readClipWarning(latch, 1599, cfg);
  assert.equal(view.clipping, true);
  assert.equal(view.clipRemainingMs, 1);

  view = readClipWarning(latch, 1600, cfg);
  assert.equal(view.clipping, false);
  assert.equal(view.clipRemainingMs, 0);
  assert.equal(view.lastClipAtMs, 100);

  // A new event extends the release deadline and keeps the highest clip peak.
  latch = stepClipWarning(latch, 0, 1000, cfg);
  assert.equal(latch.clipUntilMs, 2500);
  assert.equal(latch.clipPeakDb, 0);
  view = readClipWarning(latch, 2000, cfg);
  assert.equal(view.clipping, true);
  assert.equal(view.clipRemainingMs, 500);
});

test('clip warning defends against NaN/-Infinity and supports Infinity/explicit flags', () => {
  const cfg = { clipThresholdDb: -0.1, clipHoldMs: 500 };
  assert.equal(readClipWarning(stepClipWarning(null, Number.NaN, 0, cfg), 0, cfg).clipping, false);
  assert.equal(
    readClipWarning(stepClipWarning(null, -Infinity, 0, cfg), 0, cfg).clipping,
    false,
  );

  const infLatch = stepClipWarning(null, Infinity, 10, cfg);
  assert.equal(infLatch.clipPeakDb, 0);
  assert.equal(readClipWarning(infLatch, 10, cfg).clipping, true);

  const explicit = stepClipWarning(null, { clipped: true }, 20, cfg);
  assert.equal(explicit.clipPeakDb, 0);
  assert.equal(readClipWarning(explicit, 20, cfg).clipping, true);

  // clearClip clears first, then a simultaneous clip event re-latches.
  const cleared = stepClipWarning(infLatch, { peakDb: -12, clearClip: true }, 30, cfg);
  assert.equal(cleared.clipUntilMs, null);
  assert.equal(cleared.lastClipAtMs, null);
  assert.equal(cleared.clipPeakDb, null);

  const relatched = stepClipWarning(infLatch, { peakDb: 0, clearClip: true }, 40, cfg);
  assert.equal(relatched.lastClipAtMs, 40);
  assert.equal(relatched.clipUntilMs, 540);
});

test('clipHoldMs=0 shows the warning only on the event frame', () => {
  const cfg = { clipThresholdDb: -0.1, clipHoldMs: 0 };
  const latch = stepClipWarning(null, 0, 100, cfg);
  assert.equal(readClipWarning(latch, 100, cfg).clipping, true);
  assert.equal(readClipWarning(latch, 101, cfg).clipping, false);
});

test('createPeakClipState separates tracks and master and validates track ids', () => {
  const state = createPeakClipState({ trackIds: ['track-1', 'track-2'] });
  assert.equal(state.version, PEAK_CLIP_STATE_VERSION);
  assert.equal(state.kind, 'audio-meter-peak-clip-state');
  assert.equal(state.displayOnly, true);
  assert.equal(state.undoable, false);
  assert.equal(state.updatedAtMs, null);
  assert.deepEqual(
    state.tracks.map((track) => track.id),
    ['track-1', 'track-2'],
  );
  assert.equal(state.master.id, 'master');
  assert.equal(state.master.kind, 'master');
  assert.equal(state.tracks[0].levelDb, -60);
  assert.ok(Object.isFrozen(state));
  assert.ok(Object.isFrozen(state.tracks));
  assert.ok(Object.isFrozen(state.tracks[0]));

  assert.throws(() => createPeakClipState({ trackIds: ['track-1', 'track-1'] }), RangeError);
  assert.throws(() => createPeakClipState({ trackIds: ['master'] }), RangeError);
  assert.throws(() => createPeakClipState({ trackIds: ['all'] }), RangeError);
  assert.throws(() => createPeakClipState({ trackIds: [''] }), RangeError);
  assert.throws(() => createPeakClipState({ trackIds: [42] }), TypeError);
  assert.throws(() => createPeakClipState(null), TypeError);
});

test('updatePeakClipState keeps track and master clip states independent', () => {
  let state = createPeakClipState({ trackIds: ['voice', 'music'] });
  state = updatePeakClipState(state, {
    nowMs: 0,
    master: -12,
    tracks: { voice: -0.05, music: -6 },
  });
  let view = getPeakClipView(state, 0);
  assert.equal(view.masterClipping, false);
  assert.equal(view.anyClipping, true);
  assert.deepEqual(view.clippingTrackIds, ['voice']);
  assert.equal(view.tracks[0].clipping, true);
  assert.equal(view.tracks[1].clipping, false);
  assert.equal(view.master.levelDb, -12);

  // Clearing one track does not affect the master or other tracks.
  state = updatePeakClipState(state, { nowMs: 10, master: -0.01, tracks: { music: -0.01 } });
  state = clearClipWarning(state, 'voice');
  view = getPeakClipView(state, 10);
  assert.equal(view.tracks[0].clipping, false);
  assert.equal(view.tracks[1].clipping, true);
  assert.equal(view.masterClipping, true);
  assert.deepEqual(view.clippingTrackIds, ['music']);

  state = clearClipWarning(state, 'master');
  view = getPeakClipView(state, 10);
  assert.equal(view.masterClipping, false);
  assert.equal(view.anyClipping, true);

  state = clearClipWarning(state);
  view = getPeakClipView(state, 10);
  assert.equal(view.anyClipping, false);
  assert.equal(view.clippingTrackCount, 0);

  assert.throws(() => clearClipWarning(state, 'missing'), RangeError);
  assert.throws(() => clearClipWarning(state, 123), TypeError);
});

test('updatePeakClipState supports aliases, silence, auto-added tracks and frame shapes', () => {
  let state = createPeakClipState();
  state = updatePeakClipState(state, {
    nowMs: 100,
    tracks: {
      added: { peak: -3 },
      silent: null,
      bad: Number.NaN,
    },
  });
  let view = getPeakClipView(state, 100);
  assert.deepEqual(
    view.tracks.map((track) => track.id),
    ['added', 'silent', 'bad'],
  );
  assert.equal(view.tracks[0].levelDb, -3);
  assert.equal(view.tracks[1].silent, true);
  assert.equal(view.tracks[2].silent, true);

  // Array frame form + numeric master shorthand.
  state = updatePeakClipState(state, {
    nowMs: 200,
    master: -0.05,
    tracks: [{ id: 'added', peakDb: -20 }],
  });
  view = getPeakClipView(state, 200);
  assert.equal(view.master.clipping, true);
  assert.equal(view.tracks[0].levelDb, -20);
  assert.equal(view.tracks[0].clipping, false);

  state = updatePeakClipState(state, -Infinity, 300);
  view = getPeakClipView(state, 300);
  assert.equal(view.master.silent, true);

  // Explicit clear in the same frame works, and a clip event re-latches.
  state = updatePeakClipState(state, {
    nowMs: 400,
    master: { peakDb: -12, clearClip: true },
  });
  assert.equal(getPeakClipView(state, 400).masterClipping, false);
  state = updatePeakClipState(state, {
    nowMs: 500,
    master: { peakDb: -0.01, clearClip: true },
  });
  assert.equal(getPeakClipView(state, 500).masterClipping, true);

  // ensurePeakClipTrack is idempotent.
  const same = ensurePeakClipTrack(state, 'added');
  assert.equal(same, state);
  const withExtra = ensurePeakClipTrack(state, 'extra');
  assert.ok(withExtra.tracks.some((track) => track.id === 'extra'));
  assert.ok(!state.tracks.some((track) => track.id === 'extra'));
});

test('state validation rejects bad time, frames and malformed state', () => {
  const state = updatePeakClipState(createPeakClipState(), -6, 100);
  assert.throws(() => updatePeakClipState(state, -6, 99), RangeError);
  assert.throws(() => updatePeakClipState(state, -6, -1), RangeError);
  assert.throws(() => updatePeakClipState(state, -6, Number.NaN), TypeError);
  assert.throws(() => updatePeakClipState(state, null), TypeError);
  assert.throws(() => updatePeakClipState(state, { nowMs: 200, tracks: 5 }), TypeError);
  assert.throws(() => updatePeakClipState(state, { nowMs: 200, tracks: { master: -3 } }), RangeError);
  assert.throws(() => updatePeakClipState(state, { nowMs: 200, tracks: [{ peakDb: -3 }] }), TypeError);
  assert.throws(() => updatePeakClipState({}, -6, 200), TypeError);
  assert.throws(() => getPeakClipView(state, Number.NaN), TypeError);
  assert.throws(() => getPeakClipView(state, 'later'), TypeError);
});

test('getPeakClipView exposes narrow bar and small warning badge data', () => {
  const cfg = { peakHoldMs: 1000, peakDecayDbPerSec: 20, clipHoldMs: 500 };
  let state = createPeakClipState({ trackIds: ['t1'], config: cfg });
  state = updatePeakClipState(state, {
    nowMs: 0,
    master: -6,
    tracks: { t1: -0.05 },
  });

  const view = getPeakClipView(state, 0);
  assert.equal(view.displayOnly, true);
  assert.equal(view.undoable, false);
  assert.equal(view.apiVersion, PEAK_CLIP_API_VERSION);
  assert.equal(view.nowMs, 0);
  assert.equal(view.master.kind, 'master');
  assert.equal(view.master.id, 'master');
  assert.equal(view.master.levelPosition, 0.9);
  approx(view.master.levelPercent, 90);
  assert.equal(view.master.peakHoldDb, -6);
  assert.equal(view.master.peakHoldPosition, 0.9);
  assert.equal(view.master.holdActive, true);
  assert.equal(view.master.holdRemainingMs, 1000);
  assert.equal(view.master.clipping, false);
  assert.equal(view.tracks[0].clipping, true);
  assert.equal(view.tracks[0].clipWarning, true);
  assert.equal(view.tracks[0].clipPeakDb, -0.05);
  assert.equal(view.tracks[0].clipRemainingMs, 500);

  // Drop the live level, then read later without another update:
  // hold decays from its anchor and the clip warning releases by time alone.
  const lowered = updatePeakClipState(state, {
    nowMs: 100,
    master: -20,
    tracks: { t1: -12 },
  });
  const later = getPeakClipView(lowered, { nowMs: 1500 });
  approx(later.master.peakHoldDb, -16);
  assert.equal(later.master.holdDecaying, true);
  assert.equal(later.tracks[0].clipping, false);
  assert.equal(later.anyClipping, false);

  // processPeakClipFrame combines update + view.
  const processed = processPeakClipFrame(lowered, { master: -0.02, tracks: { t1: -12 } }, 600);
  assert.equal(processed.view.nowMs, 600);
  assert.equal(processed.view.master.clipping, true);
  assert.equal(processed.view.tracks[0].clipping, false);
  assert.equal(processed.state.updatedAtMs, 600);
});

test('serializePeakClipState / deserializePeakClipState round-trip losslessly', () => {
  let state = createPeakClipState({
    trackIds: ['voice', 'music'],
    config: { peakHoldMs: 800, peakDecayDbPerSec: 12, clipHoldMs: 400 },
  });
  state = updatePeakClipState(state, {
    nowMs: 0,
    master: -3,
    tracks: { voice: -0.05, music: -18 },
  });
  state = updatePeakClipState(state, {
    nowMs: 200,
    master: -0.02,
    tracks: { voice: -12 },
  });

  const json = serializePeakClipState(state);
  assert.equal(typeof json, 'string');
  assert.equal(json.includes('Infinity'), false);
  assert.equal(json.includes('NaN'), false);

  const restored = deserializePeakClipState(json);
  assert.deepEqual(restored, state);
  assert.deepEqual(getPeakClipView(restored, 500), getPeakClipView(state, 500));
  assert.equal(restored.displayOnly, true);
  assert.equal(restored.undoable, false);

  assert.throws(() => deserializePeakClipState('not json'), TypeError);
  assert.throws(() => deserializePeakClipState(42), TypeError);
  assert.throws(() => deserializePeakClipState('[]'), TypeError);
  assert.throws(
    () => deserializePeakClipState(JSON.stringify({ ...JSON.parse(json), version: 2 })),
    RangeError,
  );
  assert.throws(
    () => deserializePeakClipState(JSON.stringify({ ...JSON.parse(json), kind: 'other' })),
    RangeError,
  );
  const duplicate = JSON.parse(json);
  duplicate.tracks.push({ ...duplicate.tracks[0] });
  assert.throws(() => deserializePeakClipState(JSON.stringify(duplicate)), RangeError);

  const badLevel = JSON.parse(json);
  badLevel.master.levelDb = -999;
  assert.throws(() => deserializePeakClipState(JSON.stringify(badLevel)), RangeError);

  const halfLatch = JSON.parse(json);
  halfLatch.master.clipUntilMs = null;
  assert.throws(() => deserializePeakClipState(JSON.stringify(halfLatch)), RangeError);
});

test('resetPeakClipState clears values but keeps config, tracks and time', () => {
  let state = createPeakClipState({
    trackIds: ['voice'],
    config: { peakHoldMs: 500, clipHoldMs: 300 },
  });
  state = updatePeakClipState(state, {
    nowMs: 100,
    master: -0.01,
    tracks: { voice: -3 },
  });
  const reset = resetPeakClipState(state);
  assert.equal(reset.updatedAtMs, 100);
  assert.equal(reset.config.peakHoldMs, 500);
  assert.deepEqual(reset.tracks.map((track) => track.id), ['voice']);
  assert.equal(reset.tracks[0].levelDb, -60);
  assert.equal(reset.tracks[0].clipUntilMs, null);
  assert.equal(reset.master.levelDb, -60);
  assert.equal(reset.master.peakHoldSetAtMs, null);
  assert.equal(getPeakClipView(reset, 100).anyClipping, false);
  assert.equal(state.master.levelDb, -0.01, 'original state is not mutated');
});

test('applyPeakClipRecipe matches sequential API calls and validates steps', () => {
  const config = { peakHoldMs: 600, peakDecayDbPerSec: 30, clipHoldMs: 300 };
  const initial = createPeakClipState({ trackIds: ['voice'], config });

  const recipeState = applyPeakClipRecipe(initial, [
    { op: 'update', atMs: 0, master: -6, tracks: { voice: -0.05 } },
    { op: 'update', atMs: 100, master: -20, tracks: { voice: -15 } },
    { op: 'clearClip', target: 'voice' },
    { op: 'update', atMs: 250, peakDb: -0.02 },
    { op: 'ensureTrack', id: 'music' },
    { op: 'update', atMs: 300, tracks: { music: -0.03 } },
    { op: 'reset' },
    { op: 'update', atMs: 400, master: -3, tracks: { voice: -9 } },
  ]);

  let manual = initial;
  manual = updatePeakClipState(manual, {
    nowMs: 0,
    master: -6,
    tracks: { voice: -0.05 },
  });
  manual = updatePeakClipState(manual, {
    nowMs: 100,
    master: -20,
    tracks: { voice: -15 },
  });
  manual = clearClipWarning(manual, 'voice');
  manual = updatePeakClipState(manual, { nowMs: 250, master: { peakDb: -0.02 } });
  manual = ensurePeakClipTrack(manual, 'music');
  manual = updatePeakClipState(manual, {
    nowMs: 300,
    tracks: { music: -0.03 },
  });
  manual = resetPeakClipState(manual);
  manual = updatePeakClipState(manual, {
    nowMs: 400,
    master: -3,
    tracks: { voice: -9 },
  });

  assert.deepEqual(recipeState, manual);
  assert.deepEqual(getPeakClipView(recipeState, 400), getPeakClipView(manual, 400));

  assert.throws(() => applyPeakClipRecipe(initial, 'nope'), TypeError);
  assert.throws(() => applyPeakClipRecipe(initial, [null]), TypeError);
  assert.throws(() => applyPeakClipRecipe(initial, [{ op: 'update' }]), TypeError);
  assert.throws(
    () => applyPeakClipRecipe(initial, [{ op: 'update', atMs: 0, master: -6 }, { op: 'update', atMs: -1 }]),
    RangeError,
  );
  assert.throws(() => applyPeakClipRecipe(initial, [{ op: 'unknown' }]), RangeError);
  assert.throws(
    () => applyPeakClipRecipe(initial, [{ op: 'clearClip', target: 'missing' }]),
    RangeError,
  );
});

test('public state updates are pure and immutable', () => {
  const initial = createPeakClipState({ trackIds: ['t1'] });
  const next = updatePeakClipState(initial, {
    nowMs: 50,
    master: -6,
    tracks: { t1: -3 },
  });
  assert.notEqual(next, initial);
  assert.equal(initial.updatedAtMs, null);
  assert.equal(initial.master.levelDb, -60);
  assert.equal(initial.tracks[0].levelDb, -60);
  assert.equal(next.master.levelDb, -6);
  assert.equal(next.tracks[0].levelDb, -3);
  assert.throws(() => {
    'use strict';
    next.master.levelDb = 0;
  }, TypeError);
});
