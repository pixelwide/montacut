import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_DB,
  MAX_DB,
  ZERO_DB,
  ZERO_SNAP_DB,
  MIN_PAN,
  MAX_PAN,
  PAN_CENTER,
  PAN_SNAP,
  CLIP_THRESHOLD_DB,
  CAUTION_THRESHOLD_DB,
  HOT_THRESHOLD_DB,
  PEAK_HOLD_MS,
  CLIP_HOLD_MS,
  LEVEL_DECAY_DB_PER_SEC,
  PEAK_DECAY_DB_PER_SEC,
  KEY_STEP_DB,
  FINE_STEP_DB,
  PAGE_STEP_DB,
  DEFAULT_PIXELS_PER_DB,
  FINE_DRAG_SCALE,
  FADER_KEYS,
  REASONS,
  MUTE_REASONS,
  METER_ZONES,
  clampDb,
  dbToLinear,
  linearToDb,
  dbToPosition,
  positionToDb,
  clampPan,
  panToGains,
  createTrack,
  createMixerState,
  getTrack,
  setVolumeDb,
  setPan,
  setMuted,
  toggleMuted,
  setSolo,
  toggleSolo,
  setMasterVolumeDb,
  hasAnySolo,
  resolveTrackMute,
  resolveTrackOutput,
  resolveMix,
  createMeterState,
  updateMeter,
  resetMeter,
  zoneForDb,
  meterPosition,
  meterDisplay,
  createFaderDragSession,
  planFaderDrag,
  planKeyboardFader,
  applyFaderPlan,
} from '../src/modules/audio-mixer-panel.mjs';

const approx = (actual, expected, eps = 1e-6) => {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `expected ${actual} ~= ${expected} (eps ${eps})`,
  );
};

const makeState = () =>
  createMixerState({
    tracks: [
      { id: 'a1', name: 'Voice', volumeDb: 0, pan: 0 },
      { id: 'a2', name: 'Music', volumeDb: -6, pan: -1 },
      { id: 'a3', name: 'SFX', volumeDb: 3, pan: 1 },
    ],
  });

/* ------------------------------------------------------------------ */
/* Fader dB model                                                     */
/* ------------------------------------------------------------------ */

test('clampDb clamps to -60..+12', () => {
  assert.equal(clampDb(-100), MIN_DB);
  assert.equal(clampDb(100), MAX_DB);
  assert.equal(clampDb(-60), -60);
  assert.equal(clampDb(12), 12);
});

test('clampDb snaps near 0 dB within threshold', () => {
  assert.equal(clampDb(0.4), 0);
  assert.equal(clampDb(-0.4), 0);
  assert.equal(clampDb(ZERO_SNAP_DB), 0);
  assert.equal(clampDb(-ZERO_SNAP_DB), 0);
  assert.equal(clampDb(0.51), 0.51);
  assert.equal(clampDb(-0.51), -0.51);
});

test('clampDb can disable snapping', () => {
  assert.equal(clampDb(0.3, { snap: false }), 0.3);
  assert.equal(clampDb(-0.3, { snap: false }), -0.3);
});

test('clampDb rounds to 0.01 dB and rejects non-finite values', () => {
  assert.equal(clampDb(1.23456), 1.23);
  assert.equal(clampDb(-6.789), -6.79);
  assert.equal(clampDb(NaN), 0);
  assert.equal(clampDb(undefined), 0);
  assert.equal(clampDb(null), 0);
  assert.equal(clampDb('3'), 0);
  assert.equal(clampDb(Infinity), 0);
  assert.equal(clampDb(-Infinity), 0);
});

test('dbToLinear converts 0 dB to unity and clamps range', () => {
  assert.equal(dbToLinear(0), 1);
  approx(dbToLinear(-6), 0.501187, 1e-6);
  approx(dbToLinear(6), 1.995262, 1e-6);
  approx(dbToLinear(MAX_DB), 10 ** (MAX_DB / 20), 1e-9);
  approx(dbToLinear(MIN_DB), 10 ** (MIN_DB / 20), 1e-9);
  approx(dbToLinear(999), dbToLinear(MAX_DB), 1e-12);
  approx(dbToLinear(-999), dbToLinear(MIN_DB), 1e-12);
});

test('dbToLinear does not snap near 0 dB', () => {
  approx(dbToLinear(0.4), 10 ** (0.4 / 20), 1e-9);
});

test('linearToDb converts and clamps', () => {
  assert.equal(linearToDb(1), 0);
  assert.equal(linearToDb(0.5), -6.02);
  assert.equal(linearToDb(0), MIN_DB);
  assert.equal(linearToDb(-1), MIN_DB);
  assert.equal(linearToDb(NaN), MIN_DB);
  assert.equal(linearToDb(Infinity), MAX_DB);
  assert.equal(linearToDb(1e6), MAX_DB);
  assert.equal(linearToDb(1e-9), MIN_DB);
});

test('dB <-> linear roundtrip stays within 0.01 dB', () => {
  for (const db of [-60, -48.3, -24, -12, -6, -1.5, 0, 1.5, 6, 12]) {
    const round = linearToDb(dbToLinear(db));
    assert.ok(Math.abs(round - db) <= 0.01, `${db} -> ${round}`);
  }
});

test('dbToPosition maps -60..+12 to 0..1', () => {
  assert.equal(dbToPosition(MIN_DB), 0);
  assert.equal(dbToPosition(MAX_DB), 1);
  assert.equal(dbToPosition(-100), 0);
  assert.equal(dbToPosition(100), 1);
  assert.equal(dbToPosition(0), 0.8333);
});

test('positionToDb maps 0..1 to -60..+12 with snap and clamp', () => {
  assert.equal(positionToDb(0), MIN_DB);
  assert.equal(positionToDb(1), MAX_DB);
  assert.equal(positionToDb(-5), MIN_DB);
  assert.equal(positionToDb(5), MAX_DB);
  assert.equal(positionToDb(NaN), 0);
  assert.equal(positionToDb(dbToPosition(0)), 0);
  assert.equal(positionToDb(dbToPosition(-6)), -6);
});

test('positionToDb snaps near 0 dB', () => {
  const nearZeroPos = dbToPosition(0.3);
  assert.equal(positionToDb(nearZeroPos), 0);
  assert.equal(positionToDb(nearZeroPos, { snap: false }), 0.3);
});

/* ------------------------------------------------------------------ */
/* Pan model                                                          */
/* ------------------------------------------------------------------ */

test('clampPan clamps to -1..1 and rejects non-finite', () => {
  assert.equal(clampPan(-5), MIN_PAN);
  assert.equal(clampPan(5), MAX_PAN);
  assert.equal(clampPan(-1), -1);
  assert.equal(clampPan(1), 1);
  assert.equal(clampPan(NaN), PAN_CENTER);
  assert.equal(clampPan(undefined), PAN_CENTER);
  assert.equal(clampPan('left'), PAN_CENTER);
});

test('clampPan snaps near center', () => {
  assert.equal(clampPan(0.01), 0);
  assert.equal(clampPan(-0.01), 0);
  assert.equal(clampPan(PAN_SNAP), 0);
  assert.equal(clampPan(-PAN_SNAP), 0);
  assert.equal(clampPan(0.03), 0.03);
  assert.equal(clampPan(0.03, { snap: false }), 0.03);
});

test('clampPan rounds to 0.001', () => {
  assert.equal(clampPan(0.123456), 0.123);
  assert.equal(clampPan(-0.987654), -0.988);
});

test('panToGains uses equal-power pan law', () => {
  const center = panToGains(0);
  approx(center.left, Math.SQRT1_2, 1e-5);
  approx(center.right, Math.SQRT1_2, 1e-5);
  assert.deepEqual(panToGains(-1), { left: 1, right: 0 });
  assert.deepEqual(panToGains(1), { left: 0, right: 1 });
  const mid = panToGains(-0.5);
  approx(mid.left ** 2 + mid.right ** 2, 1, 1e-4);
  const invalid = panToGains(NaN);
  approx(invalid.left, Math.SQRT1_2, 1e-5);
});

/* ------------------------------------------------------------------ */
/* Track / state creation and mutation                                */
/* ------------------------------------------------------------------ */

test('createTrack normalizes defaults', () => {
  const track = createTrack({ id: 'a1', name: 'Voice' });
  assert.deepEqual(track, {
    id: 'a1',
    name: 'Voice',
    volumeDb: 0,
    pan: 0,
    muted: false,
    solo: false,
  });
});

test('createTrack clamps volume/pan and handles missing fields', () => {
  const track = createTrack({ id: 'a1', volumeDb: 99, pan: -9, muted: 1 });
  assert.equal(track.volumeDb, MAX_DB);
  assert.equal(track.pan, MIN_PAN);
  assert.equal(track.muted, false);
  assert.equal(track.name, 'a1');
  const noId = createTrack({ volumeDb: -100 });
  assert.equal(noId.id, null);
  assert.equal(noId.volumeDb, MIN_DB);
});

test('createMixerState accepts array or object input', () => {
  const fromArray = createMixerState([{ id: 'a1' }]);
  assert.equal(fromArray.tracks.length, 1);
  assert.equal(fromArray.masterVolumeDb, 0);

  const fromObject = createMixerState({
    tracks: [{ id: 'a1' }],
    masterVolumeDb: -50,
  });
  assert.equal(fromObject.masterVolumeDb, -50);

  const empty = createMixerState();
  assert.deepEqual(empty, { tracks: [], masterVolumeDb: 0 });
  const weird = createMixerState(null);
  assert.deepEqual(weird, { tracks: [], masterVolumeDb: 0 });
});

test('getTrack returns a copy or null', () => {
  const state = makeState();
  const track = getTrack(state, 'a2');
  assert.equal(track.name, 'Music');
  track.name = 'Hacked';
  assert.equal(state.tracks[1].name, 'Music');
  assert.equal(getTrack(state, 'missing'), null);
});

test('setVolumeDb clamps/snaps and returns a new state', () => {
  const state = makeState();
  const result = setVolumeDb(state, 'a1', -6.789);
  assert.equal(result.ok, true);
  assert.equal(result.reason, REASONS.OK);
  assert.equal(result.track.volumeDb, -6.79);
  assert.equal(state.tracks[0].volumeDb, 0);

  const snapped = setVolumeDb(state, 'a1', 0.2);
  assert.equal(snapped.track.volumeDb, 0);

  const clamped = setVolumeDb(state, 'a1', 500);
  assert.equal(clamped.track.volumeDb, MAX_DB);
});

test('setVolumeDb rejects unknown track and invalid value', () => {
  const state = makeState();
  const missing = setVolumeDb(state, 'nope', -3);
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, REASONS.TRACK_NOT_FOUND);
  assert.deepEqual(missing.state, state);

  const invalid = setVolumeDb(state, 'a1', NaN);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, REASONS.INVALID_VALUE);
  assert.deepEqual(invalid.state, state);

  const invalidString = setVolumeDb(state, 'a1', '3');
  assert.equal(invalidString.ok, false);
  assert.equal(invalidString.reason, REASONS.INVALID_VALUE);
});

test('setPan clamps/snaps and validates', () => {
  const state = makeState();
  const result = setPan(state, 'a1', 0.4567);
  assert.equal(result.ok, true);
  assert.equal(result.track.pan, 0.457);
  assert.equal(state.tracks[0].pan, 0);

  const snapped = setPan(state, 'a1', 0.005);
  assert.equal(snapped.track.pan, 0);

  const clamped = setPan(state, 'a1', -3);
  assert.equal(clamped.track.pan, MIN_PAN);

  const invalid = setPan(state, 'a1', Infinity);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, REASONS.INVALID_VALUE);

  const missing = setPan(state, 'nope', 0.5);
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, REASONS.TRACK_NOT_FOUND);
});

test('setMasterVolumeDb clamps and validates', () => {
  const state = makeState();
  const result = setMasterVolumeDb(state, -3.5);
  assert.equal(result.ok, true);
  assert.equal(result.masterVolumeDb, -3.5);
  assert.equal(result.state.masterVolumeDb, -3.5);
  assert.equal(state.masterVolumeDb, 0);

  const clamped = setMasterVolumeDb(state, -200);
  assert.equal(clamped.masterVolumeDb, MIN_DB);

  const snapped = setMasterVolumeDb(state, 0.2);
  assert.equal(snapped.masterVolumeDb, 0);

  const invalid = setMasterVolumeDb(state, NaN);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, REASONS.INVALID_VALUE);
});

test('mute/solo setters and toggles are pure', () => {
  const state = makeState();
  const muted = setMuted(state, 'a1', true);
  assert.equal(muted.ok, true);
  assert.equal(muted.track.muted, true);
  assert.equal(state.tracks[0].muted, false);

  const toggled = toggleMuted(muted.state, 'a1');
  assert.equal(toggled.track.muted, false);

  const soloed = setSolo(state, 'a2', true);
  assert.equal(soloed.track.solo, true);
  const unsoloed = toggleSolo(soloed.state, 'a2');
  assert.equal(unsoloed.track.solo, false);

  const missing = toggleMuted(state, 'nope');
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, REASONS.TRACK_NOT_FOUND);
});

test('hasAnySolo detects soloed tracks', () => {
  const state = makeState();
  assert.equal(hasAnySolo(state), false);
  const soloed = setSolo(state, 'a1', true).state;
  assert.equal(hasAnySolo(soloed), true);
  assert.equal(hasAnySolo(null), false);
});

/* ------------------------------------------------------------------ */
/* Mute / solo resolution                                             */
/* ------------------------------------------------------------------ */

test('resolveTrackMute audible with no solo or mute', () => {
  const state = makeState();
  const result = resolveTrackMute(state, 'a1');
  assert.equal(result.found, true);
  assert.equal(result.silent, false);
  assert.equal(result.reason, MUTE_REASONS.NONE);
  assert.equal(result.anySolo, false);
});

test('resolveTrackMute own mute silences track', () => {
  const state = setMuted(makeState(), 'a2', true).state;
  const result = resolveTrackMute(state, 'a2');
  assert.equal(result.silent, true);
  assert.equal(result.reason, MUTE_REASONS.MUTED);
});

test('solo silences all non-solo tracks', () => {
  const state = setSolo(makeState(), 'a2', true).state;
  const solo = resolveTrackMute(state, 'a2');
  assert.equal(solo.silent, false);
  assert.equal(solo.reason, MUTE_REASONS.NONE);
  const other = resolveTrackMute(state, 'a1');
  assert.equal(other.silent, true);
  assert.equal(other.reason, MUTE_REASONS.NOT_SOLOED);
  assert.equal(other.anySolo, true);
});

test('mute wins over solo (muted solo track stays silent)', () => {
  let state = setSolo(makeState(), 'a1', true).state;
  state = setMuted(state, 'a1', true).state;
  const soloMuted = resolveTrackMute(state, 'a1');
  assert.equal(soloMuted.silent, true);
  assert.equal(soloMuted.reason, MUTE_REASONS.MUTED);
  const other = resolveTrackMute(state, 'a2');
  assert.equal(other.silent, true);
  assert.equal(other.reason, MUTE_REASONS.NOT_SOLOED);
});

test('multiple solo tracks stay audible together', () => {
  let state = setSolo(makeState(), 'a1', true).state;
  state = setSolo(state, 'a3', true).state;
  assert.equal(resolveTrackMute(state, 'a1').silent, false);
  assert.equal(resolveTrackMute(state, 'a3').silent, false);
  assert.equal(resolveTrackMute(state, 'a2').silent, true);
});

test('resolveTrackMute reports unknown track', () => {
  const result = resolveTrackMute(makeState(), 'missing');
  assert.equal(result.found, false);
  assert.equal(result.silent, false);
  assert.equal(result.reason, MUTE_REASONS.TRACK_NOT_FOUND);
});

/* ------------------------------------------------------------------ */
/* Output gain resolution                                             */
/* ------------------------------------------------------------------ */

test('resolveTrackOutput combines fader, pan and master', () => {
  const state = makeState();
  const out = resolveTrackOutput(state, 'a1');
  approx(out.linear, 1, 1e-6);
  approx(out.left, Math.SQRT1_2, 1e-5);
  approx(out.right, Math.SQRT1_2, 1e-5);
  assert.equal(out.masterApplied, true);
  assert.equal(out.silent, false);
  assert.equal(out.reason, MUTE_REASONS.NONE);
});

test('resolveTrackOutput applies hard pan and track fader', () => {
  const state = makeState();
  const left = resolveTrackOutput(state, 'a2');
  approx(left.linear, dbToLinear(-6), 1e-5);
  assert.equal(left.left, round6(dbToLinear(-6)));
  assert.equal(left.right, 0);

  const right = resolveTrackOutput(state, 'a3');
  approx(right.linear, dbToLinear(3), 1e-5);
  assert.equal(right.left, 0);
  assert.equal(right.right, round6(dbToLinear(3)));
});

function round6(v) {
  return Math.round((v + Number.EPSILON) * 1e6) / 1e6;
}

test('resolveTrackOutput applies master fader to all tracks', () => {
  const state = setMasterVolumeDb(makeState(), -6).state;
  const out = resolveTrackOutput(state, 'a1');
  assert.equal(out.masterDb, -6);
  approx(out.masterLinear, dbToLinear(-6), 1e-5);
  const expected = dbToLinear(0) * dbToLinear(-6) * Math.SQRT1_2;
  approx(out.left, expected, 1e-5);
});

test('resolveTrackOutput can exclude master fader', () => {
  const state = setMasterVolumeDb(makeState(), -12).state;
  const out = resolveTrackOutput(state, 'a1', { includeMaster: false });
  assert.equal(out.masterApplied, false);
  approx(out.left, Math.SQRT1_2, 1e-5);
});

test('resolveTrackOutput silences muted and non-soloed tracks', () => {
  let state = setSolo(makeState(), 'a1', true).state;
  const soloOut = resolveTrackOutput(state, 'a1');
  assert.equal(soloOut.silent, false);
  assert.ok(soloOut.left > 0 && soloOut.right > 0);

  const maskedOut = resolveTrackOutput(state, 'a2');
  assert.equal(maskedOut.silent, true);
  assert.equal(maskedOut.reason, MUTE_REASONS.NOT_SOLOED);
  assert.equal(maskedOut.left, 0);
  assert.equal(maskedOut.right, 0);

  state = setMuted(state, 'a1', true).state;
  const mutedSolo = resolveTrackOutput(state, 'a1');
  assert.equal(mutedSolo.silent, true);
  assert.equal(mutedSolo.reason, MUTE_REASONS.MUTED);
  assert.equal(mutedSolo.left, 0);
  assert.equal(mutedSolo.right, 0);
});

test('resolveTrackOutput returns null for unknown track', () => {
  assert.equal(resolveTrackOutput(makeState(), 'missing'), null);
});

test('resolveMix reports solo/silent/audible ids and master', () => {
  let state = setSolo(makeState(), 'a2', true).state;
  state = setMasterVolumeDb(state, -3).state;
  const mix = resolveMix(state);
  assert.equal(mix.anySolo, true);
  assert.deepEqual(mix.soloTrackIds, ['a2']);
  assert.deepEqual(mix.silentTrackIds, ['a1', 'a3']);
  assert.deepEqual(mix.audibleTrackIds, ['a2']);
  assert.equal(mix.master.volumeDb, -3);
  approx(mix.master.linear, dbToLinear(-3), 1e-5);
  assert.equal(mix.tracks.length, 3);
  assert.equal(mix.tracks[0].silent, true);
});

test('resolveMix handles empty state', () => {
  const mix = resolveMix(createMixerState());
  assert.equal(mix.anySolo, false);
  assert.deepEqual(mix.tracks, []);
  assert.deepEqual(mix.silentTrackIds, []);
  assert.deepEqual(mix.audibleTrackIds, []);
  assert.equal(mix.master.volumeDb, 0);
});

/* ------------------------------------------------------------------ */
/* Level meter                                                        */
/* ------------------------------------------------------------------ */

test('createMeterState rests at floor', () => {
  const meter = createMeterState();
  assert.equal(meter.levelDb, MIN_DB);
  assert.equal(meter.peakDb, MIN_DB);
  assert.equal(meter.clipped, false);
  assert.equal(meter.clipUntilMs, null);
  assert.equal(meter.updatedAtMs, null);
  assert.deepEqual(resetMeter(), meter);
});

test('updateMeter tracks incoming peak dB and linear', () => {
  const meter = updateMeter(createMeterState(), { peakDb: -12, nowMs: 1000 });
  assert.equal(meter.levelDb, -12);
  assert.equal(meter.peakDb, -12);
  assert.equal(meter.updatedAtMs, 1000);

  const fromLinear = updateMeter(meter, {
    peakLinear: 0.5,
    nowMs: 1000,
  });
  assert.equal(fromLinear.levelDb, -6.02);
  assert.equal(fromLinear.peakDb, -6.02);
});

test('meter level decays at LEVEL_DECAY_DB_PER_SEC', () => {
  let meter = updateMeter(createMeterState(), { peakDb: 0, nowMs: 0 });
  meter = updateMeter(meter, { peakDb: MIN_DB, nowMs: 500 });
  const expected = 0 - (LEVEL_DECAY_DB_PER_SEC * 0.5);
  assert.equal(meter.levelDb, expected);
  // Peak is still held inside the hold window.
  assert.equal(meter.peakDb, 0);
});

test('meter level never decays below floor', () => {
  let meter = updateMeter(createMeterState(), { peakDb: -10, nowMs: 0 });
  meter = updateMeter(meter, { peakDb: MIN_DB, nowMs: 100000 });
  assert.equal(meter.levelDb, MIN_DB);
});

test('meter peak holds for PEAK_HOLD_MS then decays', () => {
  let meter = updateMeter(createMeterState(), { peakDb: -3, nowMs: 0 });
  meter = updateMeter(meter, { peakDb: MIN_DB, nowMs: PEAK_HOLD_MS - 1 });
  assert.equal(meter.peakDb, -3);
  assert.equal(meter.peakHoldUntilMs, PEAK_HOLD_MS);

  // Exactly at the hold boundary no decay time has elapsed yet.
  meter = updateMeter(meter, { peakDb: MIN_DB, nowMs: PEAK_HOLD_MS });
  assert.equal(meter.peakDb, -3);
  assert.equal(meter.peakHoldUntilMs, null);

  // 100 ms past the hold window decays only the elapsed post-hold time.
  meter = updateMeter(meter, { peakDb: MIN_DB, nowMs: PEAK_HOLD_MS + 100 });
  const expected = -3 - (PEAK_DECAY_DB_PER_SEC * 0.1);
  assert.equal(meter.peakDb, expected);
});

test('meter peak hold decays over longer silence', () => {
  let meter = updateMeter(createMeterState(), { peakDb: -2, nowMs: 0 });
  meter = updateMeter(meter, { peakDb: MIN_DB, nowMs: PEAK_HOLD_MS + 500 });
  const expected = -2 - (PEAK_DECAY_DB_PER_SEC * 500) / 1000;
  assert.equal(meter.peakDb, expected);
});

test('meter peak resets hold timer on a new higher peak', () => {
  let meter = updateMeter(createMeterState(), { peakDb: -6, nowMs: 0 });
  meter = updateMeter(meter, { peakDb: -3, nowMs: 1000 });
  assert.equal(meter.peakDb, -3);
  assert.equal(meter.peakHoldUntilMs, 1000 + PEAK_HOLD_MS);
});

test('meter clipping latches at 0 dB and clears after hold', () => {
  let meter = updateMeter(createMeterState(), { peakDb: 0, nowMs: 0 });
  assert.equal(meter.clipped, true);
  assert.equal(meter.clipUntilMs, CLIP_HOLD_MS);

  meter = updateMeter(meter, { peakDb: -12, nowMs: 500 });
  assert.equal(meter.clipped, true);
  assert.equal(meter.clipUntilMs, CLIP_HOLD_MS);

  meter = updateMeter(meter, { peakDb: -12, nowMs: CLIP_HOLD_MS });
  assert.equal(meter.clipped, false);
  assert.equal(meter.clipUntilMs, null);
});

test('meter clipping detects linear peak above 1.0', () => {
  const meter = updateMeter(createMeterState(), {
    peakLinear: 1.5,
    nowMs: 0,
  });
  assert.equal(meter.clipped, true);
  approx(meter.levelDb, 3.52, 0.01);
});

test('meter just below clip threshold is not clipped', () => {
  const meter = updateMeter(createMeterState(), {
    peakDb: -0.01,
    nowMs: 0,
  });
  assert.equal(meter.clipped, false);
});

test('updateMeter tolerates invalid input and backwards time', () => {
  const meter = updateMeter(createMeterState(), { peakDb: -6, nowMs: 1000 });
  const backwards = updateMeter(meter, { peakDb: MIN_DB, nowMs: 500 });
  assert.equal(backwards.levelDb, -6);
  assert.equal(backwards.updatedAtMs, 500);

  const empty = updateMeter(createMeterState(), {});
  assert.equal(empty.levelDb, MIN_DB);
  assert.equal(empty.peakDb, MIN_DB);
  assert.equal(empty.clipped, false);

  const garbage = updateMeter(createMeterState(), {
    peakDb: NaN,
    nowMs: 'later',
  });
  assert.equal(garbage.levelDb, MIN_DB);
  assert.equal(garbage.updatedAtMs, 0);
});

test('zoneForDb maps thresholds to zone colors', () => {
  assert.equal(zoneForDb(-60).zone, 'safe');
  assert.equal(zoneForDb(CAUTION_THRESHOLD_DB - 0.01).zone, 'safe');
  assert.equal(zoneForDb(CAUTION_THRESHOLD_DB).zone, 'caution');
  assert.equal(zoneForDb(HOT_THRESHOLD_DB - 0.01).zone, 'caution');
  assert.equal(zoneForDb(HOT_THRESHOLD_DB).zone, 'hot');
  assert.equal(zoneForDb(CLIP_THRESHOLD_DB - 0.01).zone, 'hot');
  assert.equal(zoneForDb(CLIP_THRESHOLD_DB).zone, 'clip');
  assert.equal(zoneForDb(99).zone, 'clip');
  assert.equal(zoneForDb(NaN).zone, 'safe');
  assert.equal(zoneForDb(CLIP_THRESHOLD_DB).color, METER_ZONES.CLIP.color);
  assert.equal(zoneForDb(-20).color, METER_ZONES.SAFE.color);
  assert.equal(zoneForDb(-10).color, METER_ZONES.CAUTION.color);
  assert.equal(zoneForDb(-2).color, METER_ZONES.HOT.color);
});

test('meterPosition maps floor..clip to 0..1', () => {
  assert.equal(meterPosition(MIN_DB), 0);
  assert.equal(meterPosition(0), 1);
  assert.equal(meterPosition(99), 1);
  assert.equal(meterPosition(-100), 0);
  assert.equal(meterPosition(-30), 0.5);
  assert.equal(meterPosition(NaN), 0);
});

test('meterDisplay returns zones, colors and positions', () => {
  let meter = updateMeter(createMeterState(), { peakDb: -3, nowMs: 0 });
  meter = updateMeter(meter, { peakDb: -20, nowMs: 500 });
  const display = meterDisplay(meter);
  assert.equal(display.levelZone, 'safe');
  assert.equal(display.peakZone, 'hot');
  assert.equal(display.levelColor, METER_ZONES.SAFE.color);
  assert.equal(display.peakColor, METER_ZONES.HOT.color);
  assert.equal(display.clipped, false);
  assert.equal(display.clipThresholdDb, 0);
  assert.equal(display.peakPosition, meterPosition(-3));
  assert.equal(display.levelPosition, meterPosition(-20));

  const clipDisplay = meterDisplay(
    updateMeter(createMeterState(), { peakDb: 0, nowMs: 0 }),
  );
  assert.equal(clipDisplay.clipped, true);
  assert.equal(clipDisplay.levelZone, 'clip');
  assert.equal(clipDisplay.peakPosition, 1);
});

test('meterDisplay tolerates empty state', () => {
  const display = meterDisplay(null);
  assert.equal(display.levelDb, MIN_DB);
  assert.equal(display.peakDb, MIN_DB);
  assert.equal(display.clipped, false);
  assert.equal(display.levelZone, 'safe');
});

/* ------------------------------------------------------------------ */
/* Fader drag plans                                                   */
/* ------------------------------------------------------------------ */

test('createFaderDragSession normalizes defaults', () => {
  const session = createFaderDragSession({
    trackId: 'a1',
    startDb: -6,
    startPointerY: 100,
  });
  assert.equal(session.trackId, 'a1');
  assert.equal(session.startDb, -6);
  assert.equal(session.startPointerY, 100);
  assert.equal(session.pixelsPerDb, DEFAULT_PIXELS_PER_DB);
  assert.equal(session.fineScale, FINE_DRAG_SCALE);
});

test('createFaderDragSession clamps start dB and rejects bad scale', () => {
  const session = createFaderDragSession({
    trackId: 'a1',
    startDb: 99,
    startPointerY: NaN,
    pixelsPerDb: 0,
    fineScale: -1,
  });
  assert.equal(session.startDb, MAX_DB);
  assert.equal(session.startPointerY, 0);
  assert.equal(session.pixelsPerDb, DEFAULT_PIXELS_PER_DB);
  assert.equal(session.fineScale, FINE_DRAG_SCALE);
});

test('planFaderDrag raises dB when dragging up', () => {
  const session = createFaderDragSession({
    trackId: 'a1',
    startDb: -6,
    startPointerY: 200,
  });
  const plan = planFaderDrag(session, { pointerY: 120 });
  assert.equal(plan.ok, true);
  assert.equal(plan.kind, 'fader-drag');
  assert.equal(plan.trackId, 'a1');
  assert.equal(plan.fromDb, -6);
  assert.equal(plan.deltaDb, 10);
  assert.equal(plan.nextDb, 4);
  assert.equal(plan.pointerDeltaPx, 80);
  assert.equal(plan.fine, false);
  assert.equal(plan.reset, false);
});

test('planFaderDrag lowers dB when dragging down', () => {
  const session = createFaderDragSession({
    trackId: 'a1',
    startDb: 0,
    startPointerY: 100,
  });
  const plan = planFaderDrag(session, { pointerY: 140 });
  assert.equal(plan.nextDb, -5);
  assert.equal(plan.deltaDb, -5);
});

test('planFaderDrag respects custom pixelsPerDb', () => {
  const session = createFaderDragSession({
    trackId: 'a1',
    startDb: 0,
    startPointerY: 100,
    pixelsPerDb: 20,
  });
  const plan = planFaderDrag(session, { pointerY: 60 });
  assert.equal(plan.nextDb, 2);
});

test('planFaderDrag Shift uses fine scale', () => {
  const session = createFaderDragSession({
    trackId: 'a1',
    startDb: -6,
    startPointerY: 200,
    pixelsPerDb: 8,
    fineScale: 0.1,
  });
  const plan = planFaderDrag(session, { pointerY: 120, shiftKey: true });
  assert.equal(plan.fine, true);
  assert.equal(plan.deltaDb, 1);
  assert.equal(plan.nextDb, -5);
});

test('planFaderDrag Alt resets to 0 dB and beats Shift', () => {
  const session = createFaderDragSession({
    trackId: 'a1',
    startDb: -8,
    startPointerY: 200,
  });
  const plan = planFaderDrag(session, {
    pointerY: 120,
    shiftKey: true,
    altKey: true,
  });
  assert.equal(plan.reset, true);
  assert.equal(plan.fine, false);
  assert.equal(plan.nextDb, 0);
  assert.equal(plan.deltaDb, 8);
});

test('planFaderDrag clamps at range boundaries', () => {
  const session = createFaderDragSession({
    trackId: 'a1',
    startDb: 10,
    startPointerY: 200,
  });
  const high = planFaderDrag(session, { pointerY: 0 });
  assert.equal(high.nextDb, MAX_DB);
  assert.equal(high.clamped, true);

  const low = planFaderDrag(
    createFaderDragSession({ trackId: 'a1', startDb: -58, startPointerY: 0 }),
    { pointerY: 200 },
  );
  assert.equal(low.nextDb, MIN_DB);
  assert.equal(low.clamped, true);
});

test('planFaderDrag snaps near 0 dB and flags snap', () => {
  const session = createFaderDragSession({
    trackId: 'a1',
    startDb: -1,
    startPointerY: 100,
    pixelsPerDb: 8,
  });
  // 8px => +1dB => raw 0 -> snap flag false because raw is already 0.
  const exact = planFaderDrag(session, { pointerY: 92 });
  assert.equal(exact.nextDb, 0);
  assert.equal(exact.snapped, false);

  // 6px => +0.75dB => raw -0.25 => snapped to 0.
  const near = planFaderDrag(session, { pointerY: 94 });
  assert.equal(near.nextDb, 0);
  assert.equal(near.snapped, true);
  assert.equal(near.deltaDb, 1);
});

test('planFaderDrag rejects invalid sessions, tracks and pointers', () => {
  assert.equal(planFaderDrag(null, { pointerY: 0 }).reason, REASONS.INVALID_SESSION);
  assert.equal(
    planFaderDrag({ trackId: 'a1', startDb: 0, startPointerY: 0, pixelsPerDb: 0 }, { pointerY: 0 }).reason,
    REASONS.INVALID_SESSION,
  );
  const noTrack = createFaderDragSession({ trackId: '', startDb: 0 });
  assert.equal(planFaderDrag(noTrack, { pointerY: 0 }).reason, REASONS.INVALID_TRACK);

  const session = createFaderDragSession({
    trackId: 'a1',
    startDb: -4,
    startPointerY: 50,
  });
  const badPointer = planFaderDrag(session, { pointerY: NaN });
  assert.equal(badPointer.ok, false);
  assert.equal(badPointer.reason, REASONS.INVALID_POINTER);
  assert.equal(badPointer.nextDb, -4);
});

/* ------------------------------------------------------------------ */
/* Keyboard plans + apply helper                                      */
/* ------------------------------------------------------------------ */

test('planKeyboardFader ArrowUp/ArrowDown adjust by 1 dB', () => {
  const up = planKeyboardFader({
    trackId: 'a1',
    currentDb: -6,
    key: 'ArrowUp',
  });
  assert.equal(up.ok, true);
  assert.equal(up.action, 'adjust');
  assert.equal(up.nextDb, -5);
  assert.equal(up.deltaDb, 1);
  assert.equal(up.fine, false);

  const down = planKeyboardFader({
    trackId: 'a1',
    currentDb: -6,
    key: 'ArrowDown',
  });
  assert.equal(down.nextDb, -7);
  assert.equal(down.deltaDb, -1);
});

test('planKeyboardFader Shift uses fine step', () => {
  const plan = planKeyboardFader({
    trackId: 'a1',
    currentDb: -6,
    key: 'ArrowUp',
    shiftKey: true,
  });
  assert.equal(plan.fine, true);
  assert.equal(plan.nextDb, -5.9);
  assert.equal(plan.deltaDb, 0.1);

  const down = planKeyboardFader({
    trackId: 'a1',
    currentDb: -6,
    key: 'ArrowDown',
    shiftKey: true,
  });
  assert.equal(down.nextDb, -6.1);
});

test('planKeyboardFader PageUp/PageDown use coarse step', () => {
  const up = planKeyboardFader({
    trackId: 'a1',
    currentDb: 0,
    key: 'PageUp',
  });
  assert.equal(up.nextDb, PAGE_STEP_DB);
  const down = planKeyboardFader({
    trackId: 'a1',
    currentDb: 0,
    key: 'PageDown',
    shiftKey: true,
  });
  assert.equal(down.nextDb, -PAGE_STEP_DB);
  assert.equal(down.fine, false);
});

test('planKeyboardFader Alt resets to 0 dB', () => {
  const plan = planKeyboardFader({
    trackId: 'a1',
    currentDb: -14.5,
    key: 'ArrowDown',
    altKey: true,
    shiftKey: true,
  });
  assert.equal(plan.action, 'reset');
  assert.equal(plan.reset, true);
  assert.equal(plan.nextDb, 0);
  assert.equal(plan.deltaDb, 14.5);
  assert.equal(plan.fine, false);
});

test('planKeyboardFader clamps and snaps at boundaries', () => {
  const high = planKeyboardFader({
    trackId: 'a1',
    currentDb: MAX_DB,
    key: 'ArrowUp',
  });
  assert.equal(high.nextDb, MAX_DB);
  assert.equal(high.clamped, true);
  assert.equal(high.deltaDb, 0);

  const low = planKeyboardFader({
    trackId: 'a1',
    currentDb: MIN_DB,
    key: 'ArrowDown',
  });
  assert.equal(low.nextDb, MIN_DB);
  assert.equal(low.clamped, true);

  const snap = planKeyboardFader({
    trackId: 'a1',
    currentDb: -0.4,
    key: 'ArrowUp',
    shiftKey: true,
  });
  assert.equal(snap.nextDb, 0);
  assert.equal(snap.snapped, true);
  assert.equal(snap.deltaDb, 0.4);
});

test('planKeyboardFader supports custom step sizes', () => {
  const plan = planKeyboardFader({
    trackId: 'a1',
    currentDb: 0,
    key: 'ArrowUp',
    stepDb: 2.5,
  });
  assert.equal(plan.nextDb, 2.5);

  const fine = planKeyboardFader({
    trackId: 'a1',
    currentDb: -6,
    key: 'ArrowUp',
    shiftKey: true,
    fineStepDb: 0.25,
  });
  assert.equal(fine.nextDb, -5.75);
});

test('planKeyboardFader rejects unsupported keys and invalid input', () => {
  const unsupported = planKeyboardFader({
    trackId: 'a1',
    currentDb: -3,
    key: 'Enter',
  });
  assert.equal(unsupported.ok, false);
  assert.equal(unsupported.reason, REASONS.UNSUPPORTED_KEY);
  assert.equal(unsupported.handled, false);
  assert.equal(unsupported.nextDb, -3);
  assert.equal(FADER_KEYS.includes('ArrowUp'), true);

  const badTrack = planKeyboardFader({
    currentDb: 0,
    key: 'ArrowUp',
  });
  assert.equal(badTrack.reason, REASONS.INVALID_TRACK);

  const badValue = planKeyboardFader({
    trackId: 'a1',
    currentDb: NaN,
    key: 'ArrowUp',
  });
  assert.equal(badValue.reason, REASONS.INVALID_VALUE);
  assert.equal(badValue.nextDb, 0);
});

test('planKeyboardFader exports default step constants', () => {
  assert.equal(KEY_STEP_DB, 1);
  assert.equal(FINE_STEP_DB, 0.1);
  assert.equal(PAGE_STEP_DB, 3);
});

test('applyFaderPlan applies drag/keyboard plans to state', () => {
  const state = makeState();
  const session = createFaderDragSession({
    trackId: 'a1',
    startDb: 0,
    startPointerY: 100,
  });
  const plan = planFaderDrag(session, { pointerY: 60 });
  const applied = applyFaderPlan(state, plan);
  assert.equal(applied.ok, true);
  assert.equal(applied.track.volumeDb, 5);
  assert.equal(state.tracks[0].volumeDb, 0);

  const keyPlan = planKeyboardFader({
    trackId: 'a2',
    currentDb: -6,
    key: 'ArrowUp',
    shiftKey: true,
  });
  const appliedKey = applyFaderPlan(state, keyPlan);
  assert.equal(appliedKey.track.volumeDb, -5.9);
});

test('applyFaderPlan rejects failed plans without touching state', () => {
  const state = makeState();
  const failed = applyFaderPlan(state, { ok: false, trackId: 'a1', nextDb: 0 });
  assert.equal(failed.ok, false);
  assert.deepEqual(failed.state, state);
  const noTrack = applyFaderPlan(state, { ok: true, trackId: 'missing', nextDb: 0 });
  assert.equal(noTrack.ok, false);
  assert.equal(noTrack.reason, REASONS.TRACK_NOT_FOUND);
  const badValue = applyFaderPlan(state, { ok: true, trackId: 'a1', nextDb: NaN });
  assert.equal(badValue.ok, false);
  assert.equal(badValue.reason, REASONS.INVALID_VALUE);
});

/* ------------------------------------------------------------------ */
/* End-to-end state immutability / JSON safety                        */
/* ------------------------------------------------------------------ */

test('state is JSON-serializable and pure across operations', () => {
  const state = makeState();
  const snapshot = JSON.parse(JSON.stringify(state));
  let next = setVolumeDb(state, 'a1', -3).state;
  next = setPan(next, 'a1', 0.5).state;
  next = setSolo(next, 'a1', true).state;
  next = setMuted(next, 'a2', true).state;
  next = setMasterVolumeDb(next, -2).state;
  assert.deepEqual(state, snapshot);
  assert.deepEqual(JSON.parse(JSON.stringify(next)).masterVolumeDb, -2);

  const mix = resolveMix(next);
  assert.equal(mix.soloTrackIds.length, 1);
  assert.equal(mix.tracks.find((t) => t.trackId === 'a1').silent, false);
  assert.equal(mix.tracks.find((t) => t.trackId === 'a2').silent, true);
  assert.equal(mix.tracks.find((t) => t.trackId === 'a3').silent, true);
});

test('meter state round-trips through JSON', () => {
  const meter = updateMeter(createMeterState(), { peakDb: -6, nowMs: 100 });
  const restored = JSON.parse(JSON.stringify(meter));
  const display = meterDisplay(restored);
  assert.equal(display.levelDb, -6);
  assert.equal(display.peakZone, 'hot');
});
