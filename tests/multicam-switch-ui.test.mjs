import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AUDIO_MODES,
  MAX_ANGLES,
  MIN_ANGLES,
  SWITCH_REASONS,
  buildAngleGrid,
  canUndoSwitch,
  computeGridLayout,
  createAudioConfig,
  createMulticamGroup,
  createSwitchState,
  getActiveAngles,
  getAngle,
  getAngleByIndex,
  getBaseAngle,
  getCurrentAngle,
  getUndoEntry,
  mapNumberKeyToAngle,
  resolveAudioAngle,
  selectAngleByKey,
  setAngleState,
  setAudioMode,
  setBaseAngle,
  switchAngle,
  undoSwitch,
  validateMulticamGroup,
} from '../src/modules/multicam-switch-ui.mjs';

function makeAngles(count = 3) {
  return Array.from({ length: count }, (_, i) => ({
    id: `cam${i + 1}`,
    offsetFrames: i * 10,
  }));
}

function makeGroup(count = 3, extra = {}) {
  return createMulticamGroup({ id: 'grp', angles: makeAngles(count), ...extra });
}

// ---------------------------------------------------------------------------
// Group model
// ---------------------------------------------------------------------------

test('createMulticamGroup builds normalized frozen group (2..9 angles)', () => {
  const group = createMulticamGroup({
    id: 'g1',
    angles: [
      { id: 'a', offsetFrames: 12, label: 'Wide' },
      { id: 'b', offsetFrames: 0, active: false, muted: true },
    ],
  });
  assert.equal(group.id, 'g1');
  assert.equal(group.angles.length, 2);
  assert.equal(group.baseAngleId, 'a');
  assert.deepEqual(group.angles[0], {
    id: 'a',
    label: 'Wide',
    offsetFrames: 12,
    active: true,
    muted: false,
  });
  assert.equal(group.angles[1].active, false);
  assert.equal(group.angles[1].muted, true);
  assert.ok(Object.isFrozen(group));
  assert.ok(Object.isFrozen(group.angles));
  assert.ok(Object.isFrozen(group.angles[0]));
});

test('createMulticamGroup accepts min 2 and max 9 angles', () => {
  assert.equal(makeGroup(MIN_ANGLES).angles.length, 2);
  assert.equal(makeGroup(MAX_ANGLES).angles.length, 9);
});

test('createMulticamGroup rejects out-of-range angle counts', () => {
  assert.throws(() => makeGroup(1), /INVALID_GROUP/);
  assert.throws(() => makeGroup(10), /INVALID_GROUP/);
});

test('createMulticamGroup rejects duplicate ids and malformed angles', () => {
  assert.throws(
    () => createMulticamGroup({ angles: [{ id: 'a' }, { id: 'a' }] }),
    /duplicate angle id/,
  );
  assert.throws(
    () => createMulticamGroup({ angles: [{ id: '' }, { id: 'b' }] }),
    /INVALID_GROUP/,
  );
  assert.throws(
    () => createMulticamGroup({ angles: [{ id: 'a', offsetFrames: 1.5 }, { id: 'b' }] }),
    /offsetFrames/,
  );
  assert.throws(
    () => createMulticamGroup({ angles: [{ id: 'a', active: 'yes' }, { id: 'b' }] }),
    /active/,
  );
  assert.throws(
    () => createMulticamGroup({ angles: [{ id: 'a', muted: 1 }, { id: 'b' }] }),
    /muted/,
  );
});

test('validateMulticamGroup reports errors without throwing', () => {
  assert.deepEqual(validateMulticamGroup({ angles: makeAngles(3) }), {
    valid: true,
    errors: [],
  });
  const bad = validateMulticamGroup({ angles: [{ id: 'only' }] });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.length > 0);
  assert.equal(validateMulticamGroup(null).valid, false);
});

test('base angle defaults to first active angle', () => {
  const group = createMulticamGroup({
    angles: [
      { id: 'a', active: false },
      { id: 'b' },
      { id: 'c' },
    ],
  });
  assert.equal(group.baseAngleId, 'b');
  assert.equal(getBaseAngle(group).id, 'b');
});

test('explicit base angle must exist and be active', () => {
  const group = createMulticamGroup({ angles: makeAngles(3), baseAngleId: 'cam2' });
  assert.equal(group.baseAngleId, 'cam2');
  assert.throws(
    () => createMulticamGroup({ angles: makeAngles(3), baseAngleId: 'nope' }),
    /baseAngleId/,
  );
  assert.throws(
    () =>
      createMulticamGroup({
        angles: [{ id: 'a', active: false }, { id: 'b' }],
        baseAngleId: 'a',
      }),
    /baseAngleId/,
  );
  assert.throws(
    () =>
      createMulticamGroup({
        angles: [{ id: 'a', active: false }, { id: 'b', active: false }],
      }),
    /active/,
  );
});

test('getAngle / getAngleByIndex / getActiveAngles helpers', () => {
  const group = createMulticamGroup({
    angles: [{ id: 'a' }, { id: 'b', active: false }, { id: 'c' }],
  });
  assert.equal(getAngle(group, 'c').id, 'c');
  assert.equal(getAngle(group, 'zz'), null);
  assert.equal(getAngleByIndex(group, 1).id, 'b');
  assert.equal(getAngleByIndex(group, 3), null);
  assert.equal(getAngleByIndex(group, -1), null);
  assert.deepEqual(
    getActiveAngles(group).map((a) => a.id),
    ['a', 'c'],
  );
});

test('setAngleState toggles muted/offset without mutating input', () => {
  const group = makeGroup(3);
  const next = setAngleState(group, 'cam2', { muted: true, offsetFrames: -4 });
  assert.equal(group.angles[1].muted, false);
  assert.equal(group.angles[1].offsetFrames, 10);
  assert.equal(next.angles[1].muted, true);
  assert.equal(next.angles[1].offsetFrames, -4);
  assert.notEqual(next, group);
  assert.throws(() => setAngleState(group, 'nope', { muted: true }), /UNKNOWN_ANGLE/);
});

test('deactivating base angle redesignates first remaining active angle', () => {
  const group = makeGroup(3);
  const next = setAngleState(group, 'cam1', { active: false });
  assert.equal(next.baseAngleId, 'cam2');
  const lastTwoOff = setAngleState(next, 'cam2', { active: false });
  assert.equal(lastTwoOff.baseAngleId, 'cam3');
});

test('deactivating the last active angle is rejected', () => {
  const group = makeGroup(2);
  const oneLeft = setAngleState(group, 'cam1', { active: false });
  assert.throws(
    () => setAngleState(oneLeft, 'cam2', { active: false }),
    /NO_ACTIVE_ANGLE/,
  );
});

test('setBaseAngle only accepts existing active angles', () => {
  const group = setAngleState(makeGroup(3), 'cam3', { active: false });
  const next = setBaseAngle(group, 'cam2');
  assert.equal(next.baseAngleId, 'cam2');
  assert.throws(() => setBaseAngle(group, 'cam3'), /INACTIVE_ANGLE/);
  assert.throws(() => setBaseAngle(group, 'nope'), /UNKNOWN_ANGLE/);
});

// ---------------------------------------------------------------------------
// Switch operation, cut point, history, undo
// ---------------------------------------------------------------------------

test('createSwitchState defaults to base angle and validates overrides', () => {
  const group = makeGroup(3, { baseAngleId: 'cam2' });
  const state = createSwitchState(group);
  assert.equal(state.currentAngleId, 'cam2');
  assert.deepEqual(state.history, []);
  assert.equal(getCurrentAngle(group, state).id, 'cam2');

  const custom = createSwitchState(group, { currentAngleId: 'cam3' });
  assert.equal(custom.currentAngleId, 'cam3');

  assert.throws(() => createSwitchState(group, { currentAngleId: 'nope' }), /UNKNOWN_ANGLE/);
  const withInactive = setAngleState(group, 'cam3', { active: false });
  assert.throws(
    () => createSwitchState(withInactive, { currentAngleId: 'cam3' }),
    /INACTIVE_ANGLE/,
  );
});

test('switchAngle during playback computes cut point with angle offset', () => {
  const group = makeGroup(3); // cam1 offset 0, cam2 offset 10, cam3 offset 20
  const state = createSwitchState(group);
  const result = switchAngle(state, group, 'cam3', { playheadFrame: 120.4, playing: true });

  assert.equal(result.accepted, true);
  assert.equal(result.ignored, false);
  assert.equal(result.rejected, false);
  assert.equal(result.reason, null);
  assert.deepEqual(result.cut, {
    frame: 120,
    sourceFrame: 140,
    angleId: 'cam3',
    previousAngleId: 'cam1',
    playing: true,
  });
  assert.equal(result.state.currentAngleId, 'cam3');
  assert.equal(result.entry.seq, 1);
  assert.equal(result.entry.frame, 120);
  assert.equal(state.currentAngleId, 'cam1');
  assert.equal(state.history.length, 0);
});

test('switchAngle when paused changes angle without producing a cut', () => {
  const group = makeGroup(3);
  const state = createSwitchState(group);
  const result = switchAngle(state, group, 'cam2', { playheadFrame: 50, playing: false });
  assert.equal(result.accepted, true);
  assert.equal(result.cut, null);
  assert.equal(result.state.currentAngleId, 'cam2');
  assert.equal(result.entry.playing, false);
  assert.equal(result.entry.frame, 50);
});

test('switchAngle rejects non-finite playhead frames', () => {
  const group = makeGroup(3);
  const state = createSwitchState(group);
  assert.throws(
    () => switchAngle(state, group, 'cam2', { playheadFrame: NaN }),
    /INVALID_FRAME/,
  );
});

test('same angle reselect is ignored without history or cut', () => {
  const group = makeGroup(3);
  const state = createSwitchState(group);
  const result = switchAngle(state, group, 'cam1', { playheadFrame: 30 });
  assert.equal(result.accepted, false);
  assert.equal(result.ignored, true);
  assert.equal(result.rejected, false);
  assert.equal(result.reason, SWITCH_REASONS.SAME_ANGLE);
  assert.equal(result.cut, null);
  assert.equal(result.entry, null);
  assert.equal(result.state, state);
  assert.equal(state.history.length, 0);
});

test('inactive and unknown angles are rejected with state unchanged', () => {
  const group = setAngleState(makeGroup(3), 'cam2', { active: false });
  const state = createSwitchState(group);

  const inactive = switchAngle(state, group, 'cam2', { playheadFrame: 40 });
  assert.equal(inactive.rejected, true);
  assert.equal(inactive.accepted, false);
  assert.equal(inactive.reason, SWITCH_REASONS.INACTIVE_ANGLE);
  assert.equal(inactive.state, state);
  assert.equal(inactive.cut, null);

  const unknown = switchAngle(state, group, 'cam9', { playheadFrame: 40 });
  assert.equal(unknown.rejected, true);
  assert.equal(unknown.reason, SWITCH_REASONS.UNKNOWN_ANGLE);
  assert.equal(unknown.state, state);
});

test('switch history records entries in order and increments seq', () => {
  const group = makeGroup(4);
  let state = createSwitchState(group);
  const r1 = switchAngle(state, group, 'cam2', { playheadFrame: 10 });
  const r2 = switchAngle(r1.state, group, 'cam3', { playheadFrame: 25 });
  const r3 = switchAngle(r2.state, group, 'cam4', { playheadFrame: 40 });
  state = r3.state;

  assert.equal(state.seq, 3);
  assert.deepEqual(
    state.history.map((e) => [e.seq, e.fromAngleId, e.toAngleId, e.frame]),
    [
      [1, 'cam1', 'cam2', 10],
      [2, 'cam2', 'cam3', 25],
      [3, 'cam3', 'cam4', 40],
    ],
  );
  assert.equal(r1.entry.sourceFrame, 20);
  assert.equal(r2.entry.sourceFrame, 45);
  assert.equal(r3.entry.sourceFrame, 70);
});

test('undoSwitch restores previous angle and trims history', () => {
  const group = makeGroup(3);
  let state = createSwitchState(group);
  state = switchAngle(state, group, 'cam2', { playheadFrame: 10 }).state;
  state = switchAngle(state, group, 'cam3', { playheadFrame: 20 }).state;

  assert.equal(canUndoSwitch(state, group), true);
  const undo = undoSwitch(state, group);
  assert.equal(undo.undone, true);
  assert.equal(undo.restoredAngleId, 'cam2');
  assert.equal(undo.entry.toAngleId, 'cam3');
  assert.equal(undo.state.currentAngleId, 'cam2');
  assert.equal(undo.state.history.length, 1);
  assert.equal(undo.state.seq, 2);

  const undo2 = undoSwitch(undo.state, group);
  assert.equal(undo2.undone, true);
  assert.equal(undo2.state.currentAngleId, 'cam1');
  assert.equal(undo2.state.history.length, 0);
  assert.equal(canUndoSwitch(undo2.state, group), false);
});

test('undo on empty history is a no-op', () => {
  const group = makeGroup(2);
  const state = createSwitchState(group);
  const result = undoSwitch(state, group);
  assert.equal(result.undone, false);
  assert.equal(result.reason, SWITCH_REASONS.NO_UNDO_TARGET);
  assert.equal(result.state, state);
  assert.equal(getUndoEntry(state, group), null);
});

test('undo target skips entries whose from-angle became inactive', () => {
  const group = makeGroup(3);
  let state = createSwitchState(group);
  state = switchAngle(state, group, 'cam2', { playheadFrame: 10 }).state; // cam1 -> cam2
  state = switchAngle(state, group, 'cam3', { playheadFrame: 20 }).state; // cam2 -> cam3

  const changed = setAngleState(group, 'cam2', { active: false });
  const target = getUndoEntry(state, changed);
  assert.equal(target.fromAngleId, 'cam1');
  assert.equal(target.toAngleId, 'cam2');

  const undo = undoSwitch(state, changed);
  assert.equal(undo.undone, true);
  assert.equal(undo.state.currentAngleId, 'cam1');
  assert.equal(undo.state.history.length, 0);
});

test('undo returns no target when only from-angle is inactive', () => {
  const group = makeGroup(2);
  let state = createSwitchState(group);
  state = switchAngle(state, group, 'cam2', { playheadFrame: 10 }).state;
  const changed = setAngleState(group, 'cam1', { active: false });
  assert.equal(getUndoEntry(state, changed), null);
  const undo = undoSwitch(state, changed);
  assert.equal(undo.undone, false);
  assert.equal(undo.state, state);
});

test('switchAngle includes audio resolution when audio config is passed', () => {
  const group = makeGroup(3);
  const state = createSwitchState(group);
  const result = switchAngle(state, group, 'cam2', {
    playheadFrame: 5,
    audio: { mode: AUDIO_MODES.FOLLOW },
  });
  assert.equal(result.audio.angleId, 'cam2');
  assert.equal(result.audio.source, AUDIO_MODES.FOLLOW);
});

// ---------------------------------------------------------------------------
// Audio follow rules
// ---------------------------------------------------------------------------

test('createAudioConfig defaults to follow and validates fixed mode', () => {
  assert.deepEqual(createAudioConfig(), { mode: 'follow', fixedAngleId: null });
  assert.deepEqual(createAudioConfig({ mode: 'fixed', fixedAngleId: 'cam2' }), {
    mode: 'fixed',
    fixedAngleId: 'cam2',
  });
  assert.throws(() => createAudioConfig({ mode: 'fixed' }), /fixedAngleId/);
  assert.throws(() => createAudioConfig({ mode: 'other' }), /INVALID_AUDIO_MODE/);
});

test('follow mode audio follows current video angle', () => {
  const group = makeGroup(3);
  const resolved = resolveAudioAngle(group, 'cam3', { mode: AUDIO_MODES.FOLLOW });
  assert.equal(resolved.angleId, 'cam3');
  assert.equal(resolved.requestedAngleId, 'cam3');
  assert.equal(resolved.muted, false);
  assert.equal(resolved.conflict, false);
  assert.equal(resolved.fallbackUsed, false);
});

test('fixed mode audio stays on fixed angle regardless of current video', () => {
  const group = makeGroup(3);
  const audio = { mode: AUDIO_MODES.FIXED, fixedAngleId: 'cam2' };
  const resolved = resolveAudioAngle(group, 'cam3', audio);
  assert.equal(resolved.angleId, 'cam2');
  assert.equal(resolved.source, AUDIO_MODES.FIXED);
  assert.equal(resolved.conflict, false);
});

test('muted current angle falls back to base then first unmuted active angle', () => {
  const group = makeGroup(3);
  // cam2 muted, base cam1 is unmuted -> fallback to base
  const mutedCam2 = setAngleState(group, 'cam2', { muted: true });
  const r1 = resolveAudioAngle(mutedCam2, 'cam2', { mode: AUDIO_MODES.FOLLOW });
  assert.equal(r1.angleId, 'cam1');
  assert.equal(r1.conflict, true);
  assert.equal(r1.fallbackUsed, true);
  assert.equal(r1.reason, SWITCH_REASONS.MUTED_ANGLE);

  // base cam1 muted too -> first active unmuted (cam3)
  const mutedBase = setAngleState(mutedCam2, 'cam1', { muted: true });
  const r2 = resolveAudioAngle(mutedBase, 'cam2', { mode: AUDIO_MODES.FOLLOW });
  assert.equal(r2.angleId, 'cam3');
  assert.equal(r2.conflict, true);
  assert.equal(r2.fallbackUsed, true);
});

test('muted fixed audio angle conflicts and falls back', () => {
  const group = setAngleState(makeGroup(3), 'cam2', { muted: true });
  const resolved = resolveAudioAngle(group, 'cam3', {
    mode: AUDIO_MODES.FIXED,
    fixedAngleId: 'cam2',
  });
  assert.equal(resolved.angleId, 'cam1');
  assert.equal(resolved.conflict, true);
  assert.equal(resolved.fallbackUsed, true);
  assert.equal(resolved.reason, SWITCH_REASONS.MUTED_ANGLE);
});

test('all angles muted resolves to no audio', () => {
  let group = makeGroup(2);
  group = setAngleState(group, 'cam1', { muted: true });
  group = setAngleState(group, 'cam2', { muted: true });
  const resolved = resolveAudioAngle(group, 'cam1', { mode: AUDIO_MODES.FOLLOW });
  assert.equal(resolved.angleId, null);
  assert.equal(resolved.muted, true);
  assert.equal(resolved.conflict, true);
  assert.equal(resolved.reason, SWITCH_REASONS.ALL_MUTED);
});

test('inactive audio target falls back to an active unmuted angle', () => {
  const group = setAngleState(makeGroup(3), 'cam2', { active: false });
  const resolved = resolveAudioAngle(group, 'cam2', { mode: AUDIO_MODES.FOLLOW });
  assert.equal(resolved.angleId, 'cam1');
  assert.equal(resolved.conflict, true);
  assert.equal(resolved.reason, SWITCH_REASONS.INACTIVE_ANGLE);
});

test('setAudioMode switches modes and computes applied angle', () => {
  const group = makeGroup(3);
  const follow = createAudioConfig();

  const toFixed = setAudioMode(group, follow, {
    mode: AUDIO_MODES.FIXED,
    fixedAngleId: 'cam2',
    currentAngleId: 'cam3',
  });
  assert.equal(toFixed.changed, true);
  assert.deepEqual(toFixed.config, { mode: 'fixed', fixedAngleId: 'cam2' });
  assert.equal(toFixed.applied.angleId, 'cam2');

  const toFollow = setAudioMode(group, toFixed.config, {
    mode: AUDIO_MODES.FOLLOW,
    currentAngleId: 'cam3',
  });
  assert.equal(toFollow.changed, true);
  assert.equal(toFollow.config.mode, 'follow');
  assert.equal(toFollow.applied.angleId, 'cam3');

  const same = setAudioMode(group, toFollow.config, {
    mode: AUDIO_MODES.FOLLOW,
    currentAngleId: 'cam1',
  });
  assert.equal(same.changed, false);
  assert.equal(same.applied.angleId, 'cam1');
});

test('setAudioMode fixed without fixedAngleId uses current angle or base', () => {
  const group = makeGroup(3, { baseAngleId: 'cam2' });
  const viaCurrent = setAudioMode(group, { mode: 'follow' }, {
    mode: AUDIO_MODES.FIXED,
    currentAngleId: 'cam3',
  });
  assert.equal(viaCurrent.config.fixedAngleId, 'cam3');
  assert.equal(viaCurrent.applied.angleId, 'cam3');

  const viaBase = setAudioMode(group, { mode: 'follow' }, { mode: AUDIO_MODES.FIXED });
  assert.equal(viaBase.config.fixedAngleId, 'cam2');
  assert.equal(viaBase.applied.angleId, 'cam2');

  assert.throws(
    () =>
      setAudioMode(group, { mode: 'follow' }, {
        mode: AUDIO_MODES.FIXED,
        fixedAngleId: 'nope',
      }),
    /UNKNOWN_ANGLE/,
  );
});

test('setAudioMode applied angle reflects muted fixed conflict', () => {
  const group = setAngleState(makeGroup(3), 'cam2', { muted: true });
  const result = setAudioMode(group, { mode: 'follow' }, {
    mode: AUDIO_MODES.FIXED,
    fixedAngleId: 'cam2',
    currentAngleId: 'cam3',
  });
  assert.equal(result.config.fixedAngleId, 'cam2');
  assert.equal(result.applied.angleId, 'cam1');
  assert.equal(result.applied.conflict, true);
});

// ---------------------------------------------------------------------------
// Grid layout and keyboard number keys
// ---------------------------------------------------------------------------

test('computeGridLayout maps 2..9 angles to deterministic rows/cols', () => {
  const expected = {
    2: [1, 2],
    3: [2, 2],
    4: [2, 2],
    5: [2, 3],
    6: [2, 3],
    7: [3, 3],
    8: [3, 3],
    9: [3, 3],
  };
  for (let count = 2; count <= 9; count += 1) {
    const layout = computeGridLayout(count);
    assert.deepEqual([layout.rows, layout.cols], expected[count], `count=${count}`);
    assert.equal(layout.rows * layout.cols >= count, true);
  }
  assert.throws(() => computeGridLayout(1), /INVALID_ANGLE_COUNT/);
  assert.throws(() => computeGridLayout(10), /INVALID_ANGLE_COUNT/);
  assert.throws(() => computeGridLayout(3.5), /INVALID_ANGLE_COUNT/);
});

test('buildAngleGrid produces cells with selected and recording flags', () => {
  const group = makeGroup(5);
  const grid = buildAngleGrid(group, {
    currentAngleId: 'cam2',
    recordingAngleId: 'cam4',
  });
  assert.equal(grid.rows, 2);
  assert.equal(grid.cols, 3);
  assert.equal(grid.cells.length, 5);
  assert.deepEqual(
    grid.cells.map((c) => [c.angleId, c.row, c.col, c.hotkey]),
    [
      ['cam1', 0, 0, '1'],
      ['cam2', 0, 1, '2'],
      ['cam3', 0, 2, '3'],
      ['cam4', 1, 0, '4'],
      ['cam5', 1, 1, '5'],
    ],
  );
  assert.deepEqual(
    grid.cells.filter((c) => c.selected).map((c) => c.angleId),
    ['cam2'],
  );
  assert.deepEqual(
    grid.cells.filter((c) => c.recording).map((c) => c.angleId),
    ['cam4'],
  );
  assert.ok(Object.isFrozen(grid));
  assert.ok(Object.isFrozen(grid.cells[0]));
});

test('buildAngleGrid recording option highlights selected angle by default', () => {
  const group = makeGroup(3);
  const grid = buildAngleGrid(group, { currentAngleId: 'cam3', recording: true });
  assert.equal(grid.cells.find((c) => c.selected).angleId, 'cam3');
  assert.equal(grid.cells.find((c) => c.recording).angleId, 'cam3');
  const noFlags = buildAngleGrid(group, { currentAngleId: 'cam1' });
  assert.equal(noFlags.cells.some((c) => c.recording), false);
});

test('mapNumberKeyToAngle maps digits, Digit/Numpad codes, and numbers', () => {
  const group = makeGroup(3);
  assert.equal(mapNumberKeyToAngle(group, '1').angleId, 'cam1');
  assert.equal(mapNumberKeyToAngle(group, 'Digit2').angleId, 'cam2');
  assert.equal(mapNumberKeyToAngle(group, 'Numpad3').angleId, 'cam3');
  assert.equal(mapNumberKeyToAngle(group, 2).angleId, 'cam2');
  assert.equal(mapNumberKeyToAngle(group, '3').valid, true);
});

test('mapNumberKeyToAngle handles out-of-range and non-number keys', () => {
  const group = makeGroup(3);
  const zero = mapNumberKeyToAngle(group, '0');
  assert.equal(zero.valid, false);
  assert.equal(zero.reason, SWITCH_REASONS.OUT_OF_RANGE);

  const tooHigh = mapNumberKeyToAngle(group, '4');
  assert.equal(tooHigh.valid, false);
  assert.equal(tooHigh.reason, SWITCH_REASONS.OUT_OF_RANGE);
  assert.equal(tooHigh.index, 3);

  const notNumber = mapNumberKeyToAngle(group, 'a');
  assert.equal(notNumber.valid, false);
  assert.equal(notNumber.reason, SWITCH_REASONS.NOT_A_NUMBER_KEY);

  const enter = mapNumberKeyToAngle(group, 'Enter');
  assert.equal(enter.reason, SWITCH_REASONS.NOT_A_NUMBER_KEY);
});

test('selectAngleByKey switches valid angle and rejects out-of-range key', () => {
  const group = makeGroup(3);
  const state = createSwitchState(group);

  const ok = selectAngleByKey(state, group, '2', { playheadFrame: 15 });
  assert.equal(ok.accepted, true);
  assert.equal(ok.state.currentAngleId, 'cam2');
  assert.equal(ok.cut.frame, 15);
  assert.equal(ok.keyInfo.angleId, 'cam2');

  const out = selectAngleByKey(ok.state, group, '9', { playheadFrame: 20 });
  assert.equal(out.rejected, true);
  assert.equal(out.reason, SWITCH_REASONS.OUT_OF_RANGE);
  assert.equal(out.state, ok.state);

  const same = selectAngleByKey(ok.state, group, '2', { playheadFrame: 25 });
  assert.equal(same.ignored, true);
  assert.equal(same.reason, SWITCH_REASONS.SAME_ANGLE);
});

test('selectAngleByKey rejects inactive angle mapped to a key', () => {
  const group = setAngleState(makeGroup(3), 'cam2', { active: false });
  const state = createSwitchState(group);
  const result = selectAngleByKey(state, group, '2', { playheadFrame: 10 });
  assert.equal(result.rejected, true);
  assert.equal(result.reason, SWITCH_REASONS.INACTIVE_ANGLE);
  assert.equal(result.state, state);
});
