import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_METER_CONFIG,
  DEFAULT_SCALE_BREAKPOINTS,
  METER_API_VERSION,
  ZONE,
  classifyZone,
  createMeterState,
  dbToPosition,
  getMeterView,
  normalizeConfig,
  positionToDb,
  processMeterFrame,
  updateMeterState,
} from '../src/modules/audio-meter-ui.mjs';

const approx = (actual, expected, epsilon = 1e-9) => {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
};

test('module exposes API version and default config', () => {
  assert.equal(METER_API_VERSION, 1);
  assert.equal(DEFAULT_METER_CONFIG.minDb, -60);
  assert.equal(DEFAULT_METER_CONFIG.maxDb, 0);
  assert.equal(DEFAULT_METER_CONFIG.warningDb, -12);
  assert.equal(DEFAULT_METER_CONFIG.dangerDb, -3);
  assert.equal(DEFAULT_SCALE_BREAKPOINTS[0][0], -60);
  assert.equal(DEFAULT_SCALE_BREAKPOINTS.at(-1)[0], 0);
});

test('normalizeConfig merges defaults and rejects invalid configs', () => {
  const cfg = normalizeConfig({ peakHoldMs: 500 });
  assert.equal(cfg.peakHoldMs, 500);
  assert.equal(cfg.minDb, -60);
  assert.ok(Object.isFrozen(cfg));

  assert.throws(() => normalizeConfig({ minDb: 0, maxDb: 0 }), RangeError);
  assert.throws(() => normalizeConfig({ warningDb: -3, dangerDb: -12 }), RangeError);
  assert.throws(() => normalizeConfig({ dangerDb: 3 }), RangeError);
  assert.throws(() => normalizeConfig({ peakHoldMs: -1 }), RangeError);
  assert.throws(() => normalizeConfig({ peakDecayDbPerSec: 0 }), RangeError);
  assert.throws(() => normalizeConfig({ clipHoldMs: Infinity }), TypeError);
  assert.throws(() => normalizeConfig(null), TypeError);
  assert.throws(
    () => normalizeConfig({ scaleBreakpoints: [[-60, 0], [-30, 0.9], [-10, 0.5]] }),
    RangeError,
  );
});

test('dbToPosition maps scale boundaries and non-finite input', () => {
  assert.equal(dbToPosition(-Infinity), 0);
  assert.equal(dbToPosition(Number.NaN), 0);
  assert.equal(dbToPosition(-120), 0);
  assert.equal(dbToPosition(-60), 0);
  assert.equal(dbToPosition(0), 1);
  assert.equal(dbToPosition(3), 1);
  assert.equal(dbToPosition(Infinity), 1);
});

test('dbToPosition is strictly monotonic and non-linear', () => {
  let prev = -1;
  for (let db = -60; db <= 0; db += 0.5) {
    const pos = dbToPosition(db);
    assert.ok(pos >= prev, `position must not decrease at ${db} dB`);
    assert.ok(pos >= 0 && pos <= 1);
    prev = pos;
  }

  // A linear -60..0 scale would put -30 dB at 0.5.
  approx(dbToPosition(-30), 0.26);
  assert.notEqual(dbToPosition(-30), 0.5);
  // Midpoint between -12 and 0 is not the same visual step as the bottom half.
  assert.ok(dbToPosition(-6) > 0.5);
});

test('dbToPosition interpolates between breakpoints', () => {
  approx(dbToPosition(-54), 0.04);
  approx(dbToPosition(-42), 0.13);
  approx(dbToPosition(-6), 0.72);
  approx(dbToPosition(-1.5), 0.93);
});

test('positionToDb is the inverse of dbToPosition', () => {
  for (const [db] of DEFAULT_SCALE_BREAKPOINTS) {
    const pos = dbToPosition(db);
    approx(positionToDb(pos), db, 1e-9);
  }
  approx(positionToDb(dbToPosition(-27.5)), -27.5, 1e-9);
  assert.equal(positionToDb(-1), -60);
  assert.equal(positionToDb(2), 0);
  assert.equal(positionToDb(Number.NaN), -60);
});

test('classifyZone applies exact zone boundaries', () => {
  assert.equal(classifyZone(-Infinity), ZONE.SAFE);
  assert.equal(classifyZone(Number.NaN), ZONE.SAFE);
  assert.equal(classifyZone(-60), ZONE.SAFE);
  assert.equal(classifyZone(-12.001), ZONE.SAFE);
  assert.equal(classifyZone(-12), ZONE.WARNING);
  assert.equal(classifyZone(-3.001), ZONE.WARNING);
  assert.equal(classifyZone(-3), ZONE.DANGER);
  assert.equal(classifyZone(0), ZONE.DANGER);
  assert.equal(classifyZone(Infinity), ZONE.DANGER);
});

test('custom thresholds and scale are respected', () => {
  const config = {
    warningDb: -18,
    dangerDb: -6,
    scaleBreakpoints: [
      [-60, 0],
      [-30, 0.25],
      [-10, 0.7],
      [0, 1],
    ],
  };
  assert.equal(classifyZone(-15, config), ZONE.WARNING);
  assert.equal(classifyZone(-5, config), ZONE.DANGER);
  approx(dbToPosition(-30, config), 0.25);
  approx(positionToDb(0.25, config), -30);
  const state = createMeterState({ channelCount: 1, config });
  const next = updateMeterState(state, [-15], 0);
  assert.equal(getMeterView(next).channels[0].zone, ZONE.WARNING);
});

test('createMeterState creates 1 or 2 silent channels and rejects bad counts', () => {
  const stereo = createMeterState();
  assert.equal(stereo.channels.length, 2);
  assert.equal(stereo.displayOnly, true);
  assert.equal(stereo.undoable, false);
  assert.equal(stereo.channels[0].levelDb, -Infinity);
  assert.equal(stereo.channels[0].peakDb, -60);
  assert.equal(stereo.channels[0].clipped, false);

  assert.equal(createMeterState(1).channels.length, 1);
  assert.equal(createMeterState({ channelCount: 2 }).channels.length, 2);
  assert.throws(() => createMeterState(0), RangeError);
  assert.throws(() => createMeterState(3), RangeError);
  assert.throws(() => createMeterState(1.5), RangeError);
});

test('updateMeterState is immutable and validates input', () => {
  const state = createMeterState(1);
  const next = updateMeterState(state, [-12], 100);
  assert.notEqual(next, state);
  assert.equal(state.channels[0].levelDb, -Infinity);
  assert.equal(next.channels[0].levelDb, -12);
  assert.equal(next.updatedAtMs, 100);

  assert.throws(() => updateMeterState(state, [-12], Number.NaN), TypeError);
  assert.throws(() => updateMeterState({}, [-12], 0), TypeError);
  assert.throws(() => updateMeterState(state, { channels: 'nope' }, 0), TypeError);
});

test('peak rises immediately and holds for the configured hold time', () => {
  let state = createMeterState(1);
  state = updateMeterState(state, [-6], 1000);
  assert.equal(state.channels[0].peakDb, -6);
  assert.equal(state.channels[0].peakAtMs, 1000);

  // Level drops, peak stays at -6 throughout the 1500 ms hold.
  state = updateMeterState(state, [-30], 2000);
  assert.equal(state.channels[0].peakDb, -6);
  state = updateMeterState(state, [-30], 2500);
  assert.equal(state.channels[0].peakDb, -6);

  // 500 ms after hold end at 24 dB/s -> -6 - 12 = -18 dB.
  state = updateMeterState(state, [-30], 3000);
  approx(state.channels[0].peakDb, -18);
  assert.equal(state.channels[0].peakAtMs, 1000);
});

test('peak decay is computed across sparse updates, not per call', () => {
  let state = createMeterState(1);
  state = updateMeterState(state, [-3], 0);
  // Hold ends at 1500; at 2500 one second has elapsed -> -3 - 24 = -27.
  const sparse = updateMeterState(state, [-40], 2500);
  approx(sparse.channels[0].peakDb, -27);

  // Regular updates over the same interval reach the same peak value.
  let stepped = state;
  for (let t = 500; t <= 2500; t += 500) {
    stepped = updateMeterState(stepped, [-40], t);
  }
  approx(stepped.channels[0].peakDb, -27, 1e-9);
});

test('peak decays to the floor and never below it', () => {
  let state = createMeterState(1);
  state = updateMeterState(state, [-1], 0);
  // Hold ends 1500, need 59 dB / 24 dB/s = 2.4583s to reach -60.
  state = updateMeterState(state, [-Infinity], 10000);
  assert.equal(state.channels[0].peakDb, -60);
  state = updateMeterState(state, [-Infinity], 20000);
  assert.equal(state.channels[0].peakDb, -60);
});

test('a new louder peak restarts the hold timer', () => {
  let state = createMeterState(1);
  state = updateMeterState(state, [-12], 0);
  state = updateMeterState(state, [-6], 1000);
  assert.equal(state.channels[0].peakDb, -6);
  assert.equal(state.channels[0].peakAtMs, 1000);
  // Hold now runs until 2500, so at 2400 peak is still -6.
  state = updateMeterState(state, [-30], 2400);
  assert.equal(state.channels[0].peakDb, -6);
  // At 2600, 100 ms past hold -> -6 - 2.4 = -8.4.
  state = updateMeterState(state, [-30], 2600);
  approx(state.channels[0].peakDb, -8.4);
});

test('level equal to current peak keeps the hold refreshed', () => {
  let state = createMeterState(1);
  state = updateMeterState(state, [-6], 0);
  state = updateMeterState(state, [-6], 1400);
  assert.equal(state.channels[0].peakAtMs, 1400);
  state = updateMeterState(state, [-6], 2800);
  assert.equal(state.channels[0].peakDb, -6);
});

test('external peakDb input participates in peak hold', () => {
  let state = createMeterState(1);
  state = updateMeterState(state, [{ levelDb: -20, peakDb: -4 }], 0);
  assert.equal(state.channels[0].levelDb, -20);
  assert.equal(state.channels[0].peakDb, -4);
});

test('silence and -Infinity produce zero bar and safe zone', () => {
  let state = createMeterState(1);
  state = updateMeterState(state, [-Infinity], 0);
  const view = getMeterView(state);
  const ch = view.channels[0];
  assert.equal(ch.levelDb, -Infinity);
  assert.equal(ch.barPosition, 0);
  assert.equal(ch.barPercent, 0);
  assert.equal(ch.peakDb, -60);
  assert.equal(ch.peakPosition, 0);
  assert.equal(ch.peakVisible, false);
  assert.equal(ch.silent, true);
  assert.equal(ch.zone, ZONE.SAFE);
  assert.equal(ch.colorStep, 0);
});

test('NaN, missing channels and -60 dB are handled as silent/floor', () => {
  let state = createMeterState(2);
  state = updateMeterState(state, [Number.NaN], 0);
  const view = getMeterView(state);
  assert.equal(view.channels[0].levelDb, -Infinity);
  assert.equal(view.channels[0].silent, true);
  assert.equal(view.channels[1].levelDb, -Infinity);
  assert.equal(view.channels[1].silent, true);

  const atFloor = updateMeterState(createMeterState(1), [-60], 0);
  const floorView = getMeterView(atFloor);
  assert.equal(floorView.channels[0].barPosition, 0);
  assert.equal(floorView.channels[0].silent, true);
  assert.equal(floorView.channels[0].peakVisible, false);
});

test('levels are clamped for display while clipping is still detected', () => {
  let state = createMeterState(1);
  state = updateMeterState(state, [6], 0);
  const view = getMeterView(state);
  assert.equal(view.channels[0].levelDb, 0);
  assert.equal(view.channels[0].barPosition, 1);
  assert.equal(view.channels[0].zone, ZONE.DANGER);
  assert.equal(view.channels[0].clipped, true);
});

test('clipping latches on 0 dBFS, holds, and expires after clipHoldMs', () => {
  let state = createMeterState(1);
  state = updateMeterState(state, [0], 0);
  assert.equal(state.channels[0].clipped, true);
  assert.equal(state.channels[0].lastClipAtMs, 0);
  assert.equal(state.channels[0].clipUntilMs, 2000);

  state = updateMeterState(state, [-20], 1000);
  assert.equal(state.channels[0].clipped, true);
  const mid = getMeterView(state, { nowMs: 1000 });
  assert.equal(mid.channels[0].clipped, true);
  assert.equal(mid.channels[0].clipRemainingMs, 1000);

  state = updateMeterState(state, [-20], 2000);
  assert.equal(state.channels[0].clipped, false);
  const expired = getMeterView(state, { nowMs: 2000 });
  assert.equal(expired.channels[0].clipped, false);
  assert.equal(expired.channels[0].clipRemainingMs, 0);
  // Last occurrence time is retained even after the indicator expires.
  assert.equal(expired.channels[0].lastClipAtMs, 0);
});

test('repeated clipping refreshes the clip hold window', () => {
  let state = createMeterState(1);
  state = updateMeterState(state, [0], 0);
  state = updateMeterState(state, [-20], 1500);
  state = updateMeterState(state, [0], 1500);
  assert.equal(state.channels[0].lastClipAtMs, 1500);
  assert.equal(state.channels[0].clipUntilMs, 3500);

  state = updateMeterState(state, [-20], 3000);
  assert.equal(state.channels[0].clipped, true);
  state = updateMeterState(state, [-20], 3500);
  assert.equal(state.channels[0].clipped, false);
});

test('explicit clipped event and clipAtMs are supported', () => {
  let state = createMeterState(1);
  state = updateMeterState(
    state,
    [{ levelDb: -20, clipped: true, clipAtMs: 1000 }],
    1200,
  );
  assert.equal(state.channels[0].clipped, true);
  assert.equal(state.channels[0].lastClipAtMs, 1000);
  assert.equal(state.channels[0].clipUntilMs, 3000);

  // Historical clip event older than the hold window is not displayed.
  state = updateMeterState(
    state,
    [{ levelDb: -20, clipped: true, clipAtMs: 0 }],
    5000,
  );
  assert.equal(state.channels[0].clipped, false);
  assert.equal(state.channels[0].lastClipAtMs, 1000);
});

test('clearClip resets the clip indicator and last clip time', () => {
  let state = createMeterState(1);
  state = updateMeterState(state, [0], 0);
  state = updateMeterState(state, [{ levelDb: -20, clearClip: true }], 500);
  assert.equal(state.channels[0].clipped, false);
  assert.equal(state.channels[0].lastClipAtMs, null);
  assert.equal(state.channels[0].clipUntilMs, null);
});

test('clearClip with a simultaneous new clip event re-latches', () => {
  let state = createMeterState(1);
  state = updateMeterState(state, [0], 0);
  state = updateMeterState(
    state,
    [{ levelDb: -20, clearClip: true, clipped: true, clipAtMs: 1000 }],
    1000,
  );
  assert.equal(state.channels[0].clipped, true);
  assert.equal(state.channels[0].lastClipAtMs, 1000);
  assert.equal(state.channels[0].clipUntilMs, 3000);
});

test('getMeterView produces bar, zone, color step and peak marker per channel', () => {
  let state = createMeterState(2);
  state = updateMeterState(state, [-20, -6], 0);
  const view = getMeterView(state, { nowMs: 0 });

  assert.equal(view.displayOnly, true);
  assert.equal(view.undoable, false);
  assert.equal(view.layout.mode, 'stereo');
  assert.deepEqual(view.layout.labels, ['L', 'R']);
  assert.equal(view.channels.length, 2);

  const [left, right] = view.channels;
  assert.equal(left.label, 'L');
  assert.equal(right.label, 'R');
  approx(left.barPosition, dbToPosition(-20));
  approx(left.barPercent, dbToPosition(-20) * 100);
  assert.equal(left.zone, ZONE.SAFE);
  assert.equal(left.colorStep, 0);
  approx(left.peakPosition, dbToPosition(-20));
  assert.equal(left.peakVisible, true);

  approx(right.barPosition, dbToPosition(-6));
  assert.equal(right.zone, ZONE.WARNING);
  assert.equal(right.colorStep, 1);
  approx(right.peakPosition, dbToPosition(-6));

  assert.equal(view.summary.maxLevelDb, -6);
  assert.equal(view.summary.maxPeakDb, -6);
  assert.equal(view.summary.worstZone, ZONE.WARNING);
  assert.equal(view.summary.clipped, false);
  assert.equal(view.summary.silent, false);
});

test('zone color steps cover safe, warning and danger', () => {
  let state = createMeterState(1);
  const cases = [
    [-30, ZONE.SAFE, 0],
    [-12, ZONE.WARNING, 1],
    [-3, ZONE.DANGER, 2],
  ];
  for (const [db, zone, step] of cases) {
    state = updateMeterState(createMeterState(1), [db], 0);
    const ch = getMeterView(state).channels[0];
    assert.equal(ch.zone, zone);
    assert.equal(ch.colorStep, step);
  }
});

test('peak marker stays at held position while bar drops', () => {
  let state = createMeterState(1);
  state = updateMeterState(state, [-3], 0);
  state = updateMeterState(state, [-30], 500);
  const view = getMeterView(state, { nowMs: 500 });
  const ch = view.channels[0];
  approx(ch.barPosition, dbToPosition(-30));
  approx(ch.peakPosition, dbToPosition(-3));
  assert.ok(ch.peakPosition > ch.barPosition);
  assert.equal(ch.zone, ZONE.SAFE);
  assert.equal(view.summary.worstZone, ZONE.SAFE);
  assert.equal(view.summary.maxPeakPosition, ch.peakPosition);
});

test('view reflects peak decay at a later nowMs without a new frame', () => {
  let state = createMeterState(1);
  state = updateMeterState(state, [-3], 0);
  const view = getMeterView(state, { nowMs: 2500 });
  const ch = view.channels[0];
  approx(ch.peakDb, -27);
  approx(ch.peakPosition, dbToPosition(-27));
});

test('mono mode merges stereo channels using max level and any-clip', () => {
  let state = createMeterState(2);
  state = updateMeterState(state, [-30, 0], 0);
  const view = getMeterView(state, { nowMs: 100, mode: 'mono' });

  assert.equal(view.layout.mode, 'mono');
  assert.equal(view.layout.requestedMode, 'mono');
  assert.equal(view.layout.channelCount, 1);
  assert.equal(view.layout.sourceChannelCount, 2);
  assert.deepEqual(view.layout.labels, ['M']);

  const ch = view.channels[0];
  assert.equal(ch.label, 'M');
  assert.equal(ch.levelDb, 0);
  approx(ch.barPosition, 1);
  assert.equal(ch.zone, ZONE.DANGER);
  assert.equal(ch.clipped, true);
  assert.equal(ch.silent, false);
  assert.equal(ch.clipRemainingMs, 1900);
  assert.equal(view.summary.clipped, true);
});

test('mono mode stays silent only when every source channel is silent', () => {
  let state = createMeterState(2);
  state = updateMeterState(state, [-Infinity, -30], 0);
  let ch = getMeterView(state, { mode: 'mono' }).channels[0];
  assert.equal(ch.silent, false);
  assert.equal(ch.levelDb, -30);

  state = updateMeterState(state, [-Infinity, -Infinity], 100);
  ch = getMeterView(state, { mode: 'mono' }).channels[0];
  assert.equal(ch.silent, true);
  assert.equal(ch.levelDb, -Infinity);
  assert.equal(ch.barPosition, 0);
});

test('auto layout chooses stereo for 2 channels and mono for 1 channel', () => {
  const stereo = getMeterView(createMeterState(2), { nowMs: 0, mode: 'auto' });
  assert.equal(stereo.layout.mode, 'stereo');
  assert.deepEqual(stereo.layout.labels, ['L', 'R']);

  const mono = getMeterView(createMeterState(1), { nowMs: 0, mode: 'auto' });
  assert.equal(mono.layout.mode, 'mono');
  assert.deepEqual(mono.layout.labels, ['M']);

  const stereoOnMono = getMeterView(createMeterState(1), { nowMs: 0, mode: 'stereo' });
  assert.equal(stereoOnMono.layout.mode, 'mono');
  assert.deepEqual(stereoOnMono.layout.labels, ['M']);

  assert.throws(() => getMeterView(createMeterState(2), { mode: 'quad' }), RangeError);
});

test('getMeterView accepts a numeric nowMs shorthand', () => {
  let state = createMeterState(1);
  state = updateMeterState(state, [0], 0);
  const view = getMeterView(state, 500);
  assert.equal(view.nowMs, 500);
  assert.equal(view.channels[0].clipped, true);
  assert.equal(view.channels[0].clipRemainingMs, 1500);
});

test('processMeterFrame returns updated state and view atomically', () => {
  const state = createMeterState(2);
  const result = processMeterFrame(
    state,
    { nowMs: 100, channels: [-18, -6] },
    { mode: 'stereo' },
  );
  assert.equal(result.state.updatedAtMs, 100);
  assert.equal(result.view.nowMs, 100);
  assert.equal(result.view.layout.mode, 'stereo');
  assert.equal(result.view.channels[0].levelDb, -18);
  assert.equal(result.view.channels[1].levelDb, -6);
  assert.equal(result.view.displayOnly, true);
  assert.equal(result.view.undoable, false);
});

test('processMeterFrame supports bare number and array frames', () => {
  const mono = processMeterFrame(createMeterState(1), -12, { nowMs: 0 });
  assert.equal(mono.view.channels[0].levelDb, -12);

  const stereo = processMeterFrame(createMeterState(2), [-12, -24], { nowMs: 0 });
  assert.equal(stereo.view.channels[0].levelDb, -12);
  assert.equal(stereo.view.channels[1].levelDb, -24);

  assert.throws(
    () => processMeterFrame(createMeterState(1), { channels: [-12] }),
    TypeError,
  );
});

test('custom hold and decay config changes peak behavior', () => {
  const config = { peakHoldMs: 500, peakDecayDbPerSec: 10, clipHoldMs: 100 };
  let state = createMeterState({ channelCount: 1, config });
  state = updateMeterState(state, [-6], 0);
  state = updateMeterState(state, [-30], 500);
  assert.equal(state.channels[0].peakDb, -6);
  state = updateMeterState(state, [-30], 1500);
  approx(state.channels[0].peakDb, -16);

  state = updateMeterState(state, [0], 2000);
  assert.equal(state.channels[0].clipped, true);
  state = updateMeterState(state, [-30], 2100);
  assert.equal(state.channels[0].clipped, false);
});
