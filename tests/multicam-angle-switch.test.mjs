import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MULTICAM_ANGLE_SWITCH_VERSION,
  MULTICAM_MIN_ANGLES,
  MULTICAM_MAX_ANGLES,
  MULTICAM_SWITCH_TARGETS,
  MULTICAM_SWITCH_REASONS,
  validateMulticamAngleGroup,
  createMulticamAngleGroup,
  getMulticamAngle,
  getEffectiveAngleOffset,
  addMulticamAngle,
  removeMulticamAngle,
  setMulticamAngleActive,
  setMulticamActiveAngle,
  createMulticamAngleState,
  getEffectiveAudioAngleId,
  getMulticamSegments,
  buildMulticamClipPlan,
  switchMulticamAngle,
  switchMulticamVideoAngle,
  switchMulticamAudioAngle,
  setMulticamAudioFollow,
  canUndoMulticamSwitch,
  canRedoMulticamSwitch,
  getMulticamSwitchHistory,
  undoMulticamSwitch,
  redoMulticamSwitch,
  executeMulticamAngleCommand,
  runMulticamAngleRecipe,
  serializeMulticamAngleGroup,
  deserializeMulticamAngleGroup,
  serializeMulticamAngleState,
  deserializeMulticamAngleState,
} from '../src/modules/multicam-angle-switch.mjs';

const makeGroup = (extra = {}) => ({
  id: 'g1',
  baseOffset: 1,
  angles: [
    { id: 'cam1', label: 'Cam 1', offset: 0 },
    { id: 'cam2', label: 'Cam 2', offset: 0.5 },
    { id: 'cam3', label: 'Cam 3', offset: -0.25 },
  ],
  activeAngleId: 'cam1',
  ...extra,
});

const makeState = (options = {}) => createMulticamAngleState(makeGroup(), {
  duration: 10,
  playing: true,
  ...options,
});

/* ------------------------------ group ---------------------------------- */

test('validateMulticamAngleGroup: valid group and defaults', () => {
  const res = validateMulticamAngleGroup(makeGroup());
  assert.equal(res.valid, true);
  assert.deepEqual(res.errors, []);

  const group = createMulticamAngleGroup({
    angles: [{ id: 'a' }, { id: 'b', offset: 2 }],
  });
  assert.equal(group.id, 'multicam');
  assert.equal(group.baseOffset, 0);
  assert.equal(group.activeAngleId, 'a');
  assert.deepEqual(group.angles, [
    { id: 'a', label: 'a', offset: 0, active: true },
    { id: 'b', label: 'b', offset: 2, active: true },
  ]);
  assert.equal(Object.isFrozen(group), true);
  assert.equal(Object.isFrozen(group.angles), true);
  assert.equal(Object.isFrozen(group.angles[0]), true);
});

test('validateMulticamAngleGroup: empty group, too few, too many', () => {
  const empty = validateMulticamAngleGroup({ angles: [] });
  assert.equal(empty.valid, false);
  assert.equal(empty.errors[0].code, MULTICAM_SWITCH_REASONS.EMPTY_GROUP);
  assert.throws(() => createMulticamAngleGroup({ angles: [] }), /EMPTY_GROUP/);

  const single = validateMulticamAngleGroup({ angles: [{ id: 'a' }] });
  assert.equal(single.errors[0].code, MULTICAM_SWITCH_REASONS.TOO_FEW_ANGLES);
  assert.throws(() => createMulticamAngleGroup({ angles: [{ id: 'a' }] }), /TOO_FEW_ANGLES/);

  const many = Array.from({ length: MULTICAM_MAX_ANGLES + 1 }, (_, i) => ({ id: `c${i}` }));
  const tooMany = validateMulticamAngleGroup({ angles: many });
  assert.equal(tooMany.errors[0].code, MULTICAM_SWITCH_REASONS.TOO_MANY_ANGLES);
  assert.equal(MULTICAM_MIN_ANGLES, 2);
});

test('validateMulticamAngleGroup: duplicate id, bad offset (NaN/Infinity), bad active angle', () => {
  const dup = validateMulticamAngleGroup({
    angles: [{ id: 'a' }, { id: 'a' }],
  });
  assert.ok(dup.errors.some((e) => e.code === MULTICAM_SWITCH_REASONS.DUPLICATE_ANGLE));

  const nan = validateMulticamAngleGroup({
    angles: [{ id: 'a', offset: NaN }, { id: 'b' }],
  });
  assert.ok(nan.errors.some((e) => e.code === MULTICAM_SWITCH_REASONS.INVALID_OFFSET));
  assert.throws(() => createMulticamAngleGroup({
    angles: [{ id: 'a', offset: NaN }, { id: 'b' }],
  }), /INVALID_OFFSET/);
  assert.throws(() => createMulticamAngleGroup({
    angles: [{ id: 'a', offset: Infinity }, { id: 'b' }],
  }), /INVALID_OFFSET/);

  const unknownActive = validateMulticamAngleGroup(makeGroup({ activeAngleId: 'nope' }));
  assert.ok(unknownActive.errors.some((e) => e.code === MULTICAM_SWITCH_REASONS.UNKNOWN_ANGLE));

  const inactiveActive = validateMulticamAngleGroup({
    angles: [{ id: 'a', active: false }, { id: 'b' }],
    activeAngleId: 'a',
  });
  assert.ok(inactiveActive.errors.some((e) => e.code === MULTICAM_SWITCH_REASONS.INACTIVE_ANGLE));

  const noneActive = validateMulticamAngleGroup({
    angles: [{ id: 'a', active: false }, { id: 'b', active: false }],
  });
  assert.ok(noneActive.errors.some((e) => e.code === MULTICAM_SWITCH_REASONS.NO_ACTIVE_ANGLE));

  assert.equal(validateMulticamAngleGroup(null).valid, false);
  assert.throws(() => createMulticamAngleGroup(null), TypeError);
});

test('getMulticamAngle / getEffectiveAngleOffset', () => {
  const group = createMulticamAngleGroup(makeGroup());
  assert.equal(getMulticamAngle(group, 'cam2').label, 'Cam 2');
  assert.equal(getMulticamAngle(group, 'missing'), null);
  assert.equal(getEffectiveAngleOffset(group, 'cam1'), 1);
  assert.equal(getEffectiveAngleOffset(group, 'cam2'), 1.5);
  assert.equal(getEffectiveAngleOffset(group, 'cam3'), 0.75);
  assert.throws(() => getEffectiveAngleOffset(group, 'missing'), /UNKNOWN_ANGLE/);
});

test('addMulticamAngle: adds with defaults, keeps active angle, rejects duplicate/max', () => {
  const group = createMulticamAngleGroup(makeGroup());
  const added = addMulticamAngle(group, { id: 'cam4', offset: 2 });
  assert.equal(added.angles.length, 4);
  assert.equal(added.activeAngleId, 'cam1');
  assert.deepEqual(added.angles[3], { id: 'cam4', label: 'cam4', offset: 2, active: true });
  assert.equal(group.angles.length, 3);

  assert.throws(() => addMulticamAngle(group, { id: 'cam1' }), /DUPLICATE_ANGLE/);
  assert.throws(() => addMulticamAngle(group, { id: 'bad', offset: NaN }), /INVALID_OFFSET/);

  let full = group;
  for (let i = 4; i <= MULTICAM_MAX_ANGLES; i += 1) {
    full = addMulticamAngle(full, { id: `cam${i}` });
  }
  assert.equal(full.angles.length, MULTICAM_MAX_ANGLES);
  assert.throws(() => addMulticamAngle(full, { id: 'overflow' }), /TOO_MANY_ANGLES/);
});

test('removeMulticamAngle: active angle correction and guards', () => {
  const group = createMulticamAngleGroup(makeGroup());
  const noCam2 = removeMulticamAngle(group, 'cam2');
  assert.deepEqual(noCam2.angles.map((a) => a.id), ['cam1', 'cam3']);
  assert.equal(noCam2.activeAngleId, 'cam1');

  const noCam1 = removeMulticamAngle(group, 'cam1');
  assert.deepEqual(noCam1.angles.map((a) => a.id), ['cam2', 'cam3']);
  assert.equal(noCam1.activeAngleId, 'cam2');

  // 활성 앵글을 모두 비활성으로 만든 뒤 활성 앵글 제거 -> 첫 남은 앵글을 활성으로 승격
  const onlyOneActive = createMulticamAngleGroup({
    angles: [
      { id: 'a', active: true },
      { id: 'b', active: false },
      { id: 'c', active: false },
    ],
    activeAngleId: 'a',
  });
  const promoted = removeMulticamAngle(onlyOneActive, 'a');
  assert.equal(promoted.activeAngleId, 'b');
  assert.equal(getMulticamAngle(promoted, 'b').active, true);

  assert.throws(() => removeMulticamAngle(group, 'missing'), /UNKNOWN_ANGLE/);
  const two = createMulticamAngleGroup({ angles: [{ id: 'a' }, { id: 'b' }] });
  assert.throws(() => removeMulticamAngle(two, 'a'), /TOO_FEW_ANGLES/);
});

test('setMulticamAngleActive / setMulticamActiveAngle', () => {
  const group = createMulticamAngleGroup(makeGroup());
  const deactivated = setMulticamAngleActive(group, 'cam1', false);
  assert.equal(getMulticamAngle(deactivated, 'cam1').active, false);
  assert.equal(deactivated.activeAngleId, 'cam2');

  const reactivated = setMulticamAngleActive(deactivated, 'cam1', true);
  assert.equal(getMulticamAngle(reactivated, 'cam1').active, true);

  const selected = setMulticamActiveAngle(group, 'cam3');
  assert.equal(selected.activeAngleId, 'cam3');
  assert.throws(() => setMulticamActiveAngle(deactivated, 'cam1'), /INACTIVE_ANGLE/);
  assert.throws(() => setMulticamActiveAngle(group, 'nope'), /UNKNOWN_ANGLE/);

  const oneActive = createMulticamAngleGroup({
    angles: [{ id: 'a' }, { id: 'b', active: false }],
  });
  assert.throws(() => setMulticamAngleActive(oneActive, 'a', false), /NO_ACTIVE_ANGLE/);
});

/* ------------------------------ state ---------------------------------- */

test('createMulticamAngleState: initial segment and input validation', () => {
  const state = makeState();
  assert.equal(state.version, MULTICAM_ANGLE_SWITCH_VERSION);
  assert.equal(state.videoAngleId, 'cam1');
  assert.equal(state.audioAngleId, 'cam1');
  assert.equal(state.audioFollowsVideo, true);
  assert.equal(getEffectiveAudioAngleId(state), 'cam1');
  assert.deepEqual(getMulticamSegments(state), [
    { start: 0, end: 10, angleId: 'cam1', audioAngleId: 'cam1' },
  ]);
  assert.equal(Object.isFrozen(state), true);
  assert.equal(Object.isFrozen(state.segments), true);
  assert.equal(Object.isFrozen(state.segments[0]), true);
  assert.equal(Object.isFrozen(state.history.past), true);

  assert.throws(() => createMulticamAngleState(makeGroup(), { duration: -1 }), /INVALID_DURATION/);
  assert.throws(() => createMulticamAngleState(makeGroup(), { duration: NaN }), /INVALID_DURATION/);
  assert.throws(() => createMulticamAngleState(makeGroup(), { duration: 10, playhead: -0.1 }), /NEGATIVE_TIME/);
  assert.throws(() => createMulticamAngleState(makeGroup(), { duration: 10, videoAngleId: 'nope' }), /UNKNOWN_ANGLE/);
  assert.throws(() => createMulticamAngleState(makeGroup(), { duration: 10, audioFollowsVideo: false, audioAngleId: 'nope' }), /UNKNOWN_ANGLE/);

  const zero = createMulticamAngleState(makeGroup());
  assert.deepEqual(zero.segments, []);
});

test('buildMulticamClipPlan: applies baseOffset and per-angle offsets', () => {
  const state = makeState();
  const plan = buildMulticamClipPlan(state);
  assert.equal(plan.length, 1);
  assert.deepEqual(plan[0], {
    index: 0,
    start: 0,
    end: 10,
    duration: 10,
    angleId: 'cam1',
    sourceStart: 1,
    sourceEnd: 11,
    audioAngleId: 'cam1',
    audioSourceStart: 1,
    audioSourceEnd: 11,
  });
  assert.equal(Object.isFrozen(plan), true);
  assert.equal(Object.isFrozen(plan[0]), true);
});

/* ------------------------------ switching ------------------------------- */

test('switchMulticamAngle: playing switch splits segment and records cut', () => {
  const s0 = makeState();
  const res = switchMulticamAngle(s0, 'cam2', { at: 4 });
  assert.equal(res.ok, true);
  assert.equal(res.status, 'applied');
  assert.equal(s0.segments.length, 1);

  const s1 = res.state;
  assert.equal(s1.videoAngleId, 'cam2');
  assert.equal(s1.audioAngleId, 'cam2');
  assert.equal(s1.segments.length, 2);
  assert.deepEqual(s1.segments, [
    { start: 0, end: 4, angleId: 'cam1', audioAngleId: 'cam1' },
    { start: 4, end: 10, angleId: 'cam2', audioAngleId: 'cam2' },
  ]);
  assert.equal(res.cut.at, 4);
  assert.equal(res.cut.kind, 'video');
  assert.equal(res.cut.fromAngleId, 'cam1');
  assert.equal(res.cut.toAngleId, 'cam2');
  assert.equal(res.cut.sourceTime, 4 + 1.5);
  assert.equal(res.cut.audioSourceTime, 4 + 1.5);
  assert.equal(s1.cuts.length, 1);
  assert.equal(s1.history.past.length, 1);

  const plan = buildMulticamClipPlan(s1);
  assert.equal(plan.length, 2);
  assert.equal(plan[1].angleId, 'cam2');
  assert.equal(plan[1].sourceStart, 4 + 1.5);
  assert.equal(plan[1].sourceEnd, 10 + 1.5);
});

test('switchMulticamAngle: same angle reselect is noop and unchanged', () => {
  const s0 = makeState();
  const res = switchMulticamAngle(s0, 'cam1', { at: 4 });
  assert.equal(res.ok, true);
  assert.equal(res.status, 'noop');
  assert.equal(res.reason, MULTICAM_SWITCH_REASONS.SAME_ANGLE);
  assert.equal(res.state, s0);
  assert.equal(res.cut, null);
  assert.equal(s0.segments.length, 1);
  assert.equal(s0.history.past.length, 0);
  assert.equal(s0.cuts.length, 0);
});

test('switchMulticamAngle: switch back and merge adjacent same-angle segments', () => {
  let state = makeState();
  state = switchMulticamAngle(state, 'cam2', { at: 3 }).state;
  state = switchMulticamAngle(state, 'cam1', { at: 6 }).state;
  assert.deepEqual(state.segments, [
    { start: 0, end: 3, angleId: 'cam1', audioAngleId: 'cam1' },
    { start: 3, end: 6, angleId: 'cam2', audioAngleId: 'cam2' },
    { start: 6, end: 10, angleId: 'cam1', audioAngleId: 'cam1' },
  ]);

  // 전환 지점이 세그먼트 경계와 같으면 새 세그먼트만 교체되고 인접 동일 앵글은 병합된다.
  const atBoundary = switchMulticamAngle(state, 'cam2', { at: 6 });
  assert.equal(atBoundary.ok, true);
  assert.equal(atBoundary.state.videoAngleId, 'cam2');
  assert.deepEqual(atBoundary.state.segments, [
    { start: 0, end: 3, angleId: 'cam1', audioAngleId: 'cam1' },
    { start: 3, end: 10, angleId: 'cam2', audioAngleId: 'cam2' },
  ]);
});

test('switchMulticamAngle: paused switch updates angle without split/cut', () => {
  const s0 = makeState({ playing: false });
  const res = switchMulticamAngle(s0, 'cam3', { at: 4 });
  assert.equal(res.ok, true);
  assert.equal(res.status, 'applied');
  assert.equal(res.cut, null);
  assert.equal(res.state.videoAngleId, 'cam3');
  assert.equal(res.state.segments.length, 1);
  assert.equal(res.state.segments[0].angleId, 'cam1');
  assert.equal(res.state.cuts.length, 0);
  assert.equal(res.state.history.past.length, 1);
});

test('switchMulticamAngle: edge times (0 and duration) and invalid times', () => {
  const s0 = makeState();

  const atZero = switchMulticamAngle(s0, 'cam2', { at: 0 });
  assert.equal(atZero.ok, true);
  assert.deepEqual(atZero.state.segments, [
    { start: 0, end: 10, angleId: 'cam2', audioAngleId: 'cam2' },
  ]);

  const atEnd = switchMulticamAngle(s0, 'cam2', { at: 10 });
  assert.equal(atEnd.ok, true);
  assert.deepEqual(atEnd.state.segments, [
    { start: 0, end: 10, angleId: 'cam1', audioAngleId: 'cam1' },
  ]);
  assert.equal(atEnd.cut.at, 10);

  const negative = switchMulticamAngle(s0, 'cam2', { at: -1 });
  assert.equal(negative.ok, false);
  assert.equal(negative.reason, MULTICAM_SWITCH_REASONS.NEGATIVE_TIME);
  assert.equal(negative.state, s0);

  const nan = switchMulticamAngle(s0, 'cam2', { at: NaN });
  assert.equal(nan.ok, false);
  assert.equal(nan.reason, MULTICAM_SWITCH_REASONS.INVALID_TIME);

  const outOfRange = switchMulticamAngle(s0, 'cam2', { at: 11 });
  assert.equal(outOfRange.ok, false);
  assert.equal(outOfRange.reason, MULTICAM_SWITCH_REASONS.TIME_OUT_OF_RANGE);
  assert.equal(outOfRange.state, s0);
});

test('switchMulticamAngle: unknown/inactive angle and bad target are blocked', () => {
  const s0 = makeState();
  const missing = switchMulticamAngle(s0, 'nope', { at: 1 });
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, MULTICAM_SWITCH_REASONS.UNKNOWN_ANGLE);
  assert.equal(missing.state, s0);

  const groupWithInactive = createMulticamAngleGroup({
    angles: [
      { id: 'a', active: true },
      { id: 'b', active: true },
      { id: 'c', active: false },
    ],
  });
  const state = createMulticamAngleState(groupWithInactive, { duration: 5, playing: true });
  const inactive = switchMulticamAngle(state, 'c', { at: 1 });
  assert.equal(inactive.ok, false);
  assert.equal(inactive.reason, MULTICAM_SWITCH_REASONS.INACTIVE_ANGLE);
  assert.equal(inactive.state, state);

  const badTarget = switchMulticamAngle(s0, 'cam2', { at: 1, target: 'subtitle' });
  assert.equal(badTarget.ok, false);
  assert.equal(badTarget.reason, MULTICAM_SWITCH_REASONS.INVALID_TARGET);
});

/* ------------------------------ audio ----------------------------------- */

test('audio source is independent from video angle', () => {
  const s0 = makeState();
  const independent = setMulticamAudioFollow(s0, false);
  assert.equal(independent.ok, true);
  assert.equal(independent.state.audioFollowsVideo, false);
  assert.equal(independent.state.videoAngleId, 'cam1');
  assert.equal(independent.state.audioAngleId, 'cam1');

  const audioSwitch = switchMulticamAudioAngle(independent.state, 'cam3', { at: 2 });
  assert.equal(audioSwitch.ok, true);
  assert.equal(audioSwitch.state.videoAngleId, 'cam1');
  assert.equal(audioSwitch.state.audioAngleId, 'cam3');
  assert.equal(audioSwitch.state.audioFollowsVideo, false);
  assert.equal(audioSwitch.cut.kind, 'audio');
  assert.equal(audioSwitch.cut.toAngleId, 'cam1');
  assert.equal(audioSwitch.cut.toAudioAngleId, 'cam3');
  assert.deepEqual(audioSwitch.state.segments, [
    { start: 0, end: 2, angleId: 'cam1', audioAngleId: 'cam1' },
    { start: 2, end: 10, angleId: 'cam1', audioAngleId: 'cam3' },
  ]);

  const videoSwitch = switchMulticamVideoAngle(audioSwitch.state, 'cam2', { at: 5 });
  assert.equal(videoSwitch.ok, true);
  assert.equal(videoSwitch.state.videoAngleId, 'cam2');
  assert.equal(videoSwitch.state.audioAngleId, 'cam3');
  assert.deepEqual(videoSwitch.state.segments, [
    { start: 0, end: 2, angleId: 'cam1', audioAngleId: 'cam1' },
    { start: 2, end: 5, angleId: 'cam1', audioAngleId: 'cam3' },
    { start: 5, end: 10, angleId: 'cam2', audioAngleId: 'cam3' },
  ]);

  const plan = buildMulticamClipPlan(videoSwitch.state);
  assert.equal(plan[2].angleId, 'cam2');
  assert.equal(plan[2].sourceStart, 5 + 1.5);
  assert.equal(plan[2].audioAngleId, 'cam3');
  assert.equal(plan[2].audioSourceStart, 5 + 0.75);
});

test('audio follows video by default and updates with video switch', () => {
  const s0 = makeState();
  const res = switchMulticamVideoAngle(s0, 'cam2', { at: 4 });
  assert.equal(res.state.audioAngleId, 'cam2');
  assert.equal(res.state.audioFollowsVideo, true);
  assert.equal(res.state.segments[1].audioAngleId, 'cam2');
  assert.equal(res.cut.audioSourceTime, 4 + 1.5);

  // following 상태에서 오디오를 같은 영상 앵글로 선택하면 독립 모드로 전환된다.
  const audioSame = switchMulticamAudioAngle(res.state, 'cam2', { at: 6 });
  assert.equal(audioSame.ok, true);
  assert.equal(audioSame.state.audioFollowsVideo, false);
  assert.equal(audioSame.state.audioAngleId, 'cam2');

  const noop = setMulticamAudioFollow(s0, true);
  assert.equal(noop.status, 'noop');
  assert.equal(noop.state, s0);
  assert.equal(setMulticamAudioFollow(s0, 'yes').ok, false);
});

test('switchMulticamAngle target both sets video and audio', () => {
  const s0 = makeState();
  const res = switchMulticamAngle(s0, 'cam3', {
    at: 4,
    target: MULTICAM_SWITCH_TARGETS.BOTH,
  });
  assert.equal(res.ok, true);
  assert.equal(res.state.videoAngleId, 'cam3');
  assert.equal(res.state.audioAngleId, 'cam3');
  assert.equal(res.state.segments[1].audioAngleId, 'cam3');
});

/* ------------------------------ undo/redo ------------------------------- */

test('undo/redo: restores angles, segments, cuts and clears redo on new switch', () => {
  const s0 = makeState();
  const r1 = switchMulticamAngle(s0, 'cam2', { at: 3 });
  const r2 = switchMulticamAngle(r1.state, 'cam3', { at: 6 });

  assert.equal(canUndoMulticamSwitch(s0), false);
  assert.equal(canRedoMulticamSwitch(s0), false);
  assert.equal(canUndoMulticamSwitch(r2.state), true);
  assert.equal(canRedoMulticamSwitch(r2.state), false);
  assert.equal(getMulticamSwitchHistory(r2.state).past.length, 2);

  const u1 = undoMulticamSwitch(r2.state);
  assert.equal(u1.ok, true);
  assert.equal(u1.status, 'undone');
  assert.equal(u1.state.videoAngleId, 'cam2');
  assert.equal(u1.state.segments.length, 2);
  assert.equal(u1.state.cuts.length, 1);
  assert.equal(canRedoMulticamSwitch(u1.state), true);

  const u2 = undoMulticamSwitch(u1.state);
  assert.equal(u2.ok, true);
  assert.equal(u2.state.videoAngleId, 'cam1');
  assert.equal(u2.state.segments.length, 1);
  assert.equal(u2.state.cuts.length, 0);

  const nothing = undoMulticamSwitch(u2.state);
  assert.equal(nothing.ok, false);
  assert.equal(nothing.reason, MULTICAM_SWITCH_REASONS.NOTHING_TO_UNDO);

  const redone = redoMulticamSwitch(u2.state);
  assert.equal(redone.ok, true);
  assert.equal(redone.status, 'redone');
  assert.equal(redone.state.videoAngleId, 'cam2');
  assert.equal(redone.state.segments.length, 2);

  const redone2 = redoMulticamSwitch(redone.state);
  assert.equal(redone2.state.videoAngleId, 'cam3');
  assert.equal(redoMulticamSwitch(redone2.state).reason, MULTICAM_SWITCH_REASONS.NOTHING_TO_REDO);

  // undo 후 새 전환을 하면 redo 스택이 비워진다.
  const branch = switchMulticamAngle(redone.state, 'cam1', { at: 8 });
  assert.equal(branch.state.history.future.length, 0);
  assert.equal(canRedoMulticamSwitch(branch.state), false);
});

test('undo/redo: covers audio follow and independent audio switch', () => {
  const s0 = makeState();
  const r1 = switchMulticamAudioAngle(s0, 'cam3', { at: 2 });
  assert.equal(r1.state.audioFollowsVideo, false);
  assert.equal(r1.state.audioAngleId, 'cam3');

  const u = undoMulticamSwitch(r1.state);
  assert.equal(u.state.audioFollowsVideo, true);
  assert.equal(u.state.audioAngleId, 'cam1');
  assert.equal(u.state.segments.length, 1);

  const r = redoMulticamSwitch(u.state);
  assert.equal(r.state.audioFollowsVideo, false);
  assert.equal(r.state.audioAngleId, 'cam3');
  assert.equal(r.state.segments.length, 2);
});

/* ------------------------------ group commands -------------------------- */

test('executeMulticamAngleCommand: addAngle/removeAngle reconcile active angle and segments', () => {
  let state = makeState();
  state = switchMulticamAngle(state, 'cam2', { at: 5 }).state;
  assert.equal(state.videoAngleId, 'cam2');

  const added = executeMulticamAngleCommand(state, {
    type: 'addAngle',
    angle: { id: 'cam4', offset: 1 },
  });
  assert.equal(added.ok, true);
  assert.equal(added.state.group.angles.length, 4);

  // 활성 앵글 cam2 제거 -> 그룹 활성 앵글(cam1)로 보정, 세그먼트 참조도 보정
  const removed = executeMulticamAngleCommand(added.state, {
    type: 'removeAngle',
    angleId: 'cam2',
  });
  assert.equal(removed.ok, true);
  assert.equal(removed.state.videoAngleId, 'cam1');
  assert.equal(removed.state.audioAngleId, 'cam1');
  assert.equal(removed.state.group.angles.some((a) => a.id === 'cam2'), false);
  assert.deepEqual(removed.state.segments, [
    { start: 0, end: 10, angleId: 'cam1', audioAngleId: 'cam1' },
  ]);

  const badRemove = executeMulticamAngleCommand(removed.state, {
    type: 'removeAngle',
    angleId: 'nope',
  });
  assert.equal(badRemove.ok, false);
  assert.equal(badRemove.reason, MULTICAM_SWITCH_REASONS.UNKNOWN_ANGLE);

  const badAdd = executeMulticamAngleCommand(removed.state, {
    type: 'addAngle',
    angle: { id: 'cam1' },
  });
  assert.equal(badAdd.ok, false);
  assert.equal(badAdd.reason, MULTICAM_SWITCH_REASONS.DUPLICATE_ANGLE);
});

/* ------------------------------ AI API/recipe --------------------------- */

test('executeMulticamAngleCommand: commands and shorthand', () => {
  const s0 = makeState();

  const switchRes = executeMulticamAngleCommand(s0, {
    type: 'switchAngle',
    angleId: 'cam2',
    at: 3,
    playing: true,
  });
  assert.equal(switchRes.ok, true);
  assert.equal(switchRes.state.videoAngleId, 'cam2');

  const videoRes = executeMulticamAngleCommand(switchRes.state, {
    type: 'switchVideoAngle',
    angleId: 'cam3',
    at: 5,
  });
  assert.equal(videoRes.ok, true);
  assert.equal(videoRes.state.videoAngleId, 'cam3');

  const audioRes = executeMulticamAngleCommand(videoRes.state, {
    type: 'switchAudioAngle',
    angleId: 'cam1',
    at: 7,
  });
  assert.equal(audioRes.ok, true);
  assert.equal(audioRes.state.audioAngleId, 'cam1');
  assert.equal(audioRes.state.videoAngleId, 'cam3');

  const followRes = executeMulticamAngleCommand(audioRes.state, {
    type: 'setAudioFollow',
    follow: true,
  });
  assert.equal(followRes.ok, true);
  assert.equal(followRes.state.audioFollowsVideo, true);
  assert.equal(followRes.state.audioAngleId, 'cam3');

  // shorthand: type 없이 angleId만 -> switchAngle, follow만 -> setAudioFollow
  const shorthand = executeMulticamAngleCommand(s0, { angleId: 'cam2', at: 2 });
  assert.equal(shorthand.ok, true);
  assert.equal(shorthand.state.videoAngleId, 'cam2');
  const shorthandFollow = executeMulticamAngleCommand(s0, { follow: false });
  assert.equal(shorthandFollow.ok, true);
  assert.equal(shorthandFollow.state.audioFollowsVideo, false);

  const undoRes = executeMulticamAngleCommand(switchRes.state, { type: 'undo' });
  assert.equal(undoRes.ok, true);
  assert.equal(undoRes.state.videoAngleId, 'cam1');
  const redoRes = executeMulticamAngleCommand(undoRes.state, { type: 'redo' });
  assert.equal(redoRes.ok, true);
  assert.equal(redoRes.state.videoAngleId, 'cam2');

  const unknown = executeMulticamAngleCommand(s0, { type: 'bogus' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, MULTICAM_SWITCH_REASONS.UNKNOWN_COMMAND);
  assert.equal(executeMulticamAngleCommand(s0, null).ok, false);
  assert.equal(executeMulticamAngleCommand(s0, { type: 'switchAngle' }).ok, false);
});

test('runMulticamAngleRecipe: applies steps and stops on first blocked step', () => {
  const s0 = makeState();
  const ok = runMulticamAngleRecipe(s0, [
    { type: 'switchAngle', angleId: 'cam2', at: 3 },
    { type: 'switchAudioAngle', angleId: 'cam3', at: 5 },
    { type: 'switchAngle', angleId: 'cam1', at: 8 },
  ]);
  assert.equal(ok.ok, true);
  assert.equal(ok.failedAt, null);
  assert.equal(ok.results.length, 3);
  assert.equal(ok.state.videoAngleId, 'cam1');
  assert.equal(ok.state.audioAngleId, 'cam3');
  assert.equal(ok.state.segments.length, 4);

  const stopped = runMulticamAngleRecipe(s0, [
    { type: 'switchAngle', angleId: 'cam2', at: 3 },
    { type: 'switchAngle', angleId: 'nope', at: 4 },
    { type: 'switchAngle', angleId: 'cam3', at: 5 },
  ]);
  assert.equal(stopped.ok, false);
  assert.equal(stopped.failedAt, 1);
  assert.equal(stopped.reason, MULTICAM_SWITCH_REASONS.UNKNOWN_ANGLE);
  assert.equal(stopped.state.videoAngleId, 'cam2');
  assert.equal(stopped.results.length, 2);

  const invalid = runMulticamAngleRecipe(s0, 'not-array');
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, MULTICAM_SWITCH_REASONS.INVALID_RECIPE);
});

/* ------------------------------ serialization --------------------------- */

test('serialize/deserialize state roundtrip preserves everything', () => {
  let state = makeState();
  state = switchMulticamAngle(state, 'cam2', { at: 3 }).state;
  state = switchMulticamAudioAngle(state, 'cam3', { at: 6 }).state;

  const json = serializeMulticamAngleState(state);
  assert.equal(typeof json, 'string');

  const restored = deserializeMulticamAngleState(json);
  assert.ok(restored);
  assert.equal(restored.videoAngleId, state.videoAngleId);
  assert.equal(restored.audioAngleId, state.audioAngleId);
  assert.equal(restored.audioFollowsVideo, state.audioFollowsVideo);
  assert.deepEqual(restored.segments, state.segments);
  assert.deepEqual(restored.cuts, state.cuts);
  assert.equal(restored.history.past.length, state.history.past.length);
  assert.equal(Object.isFrozen(restored), true);

  // 복원된 상태에서도 undo/redo가 동작한다.
  const undo = undoMulticamSwitch(restored);
  assert.equal(undo.ok, true);
  assert.equal(undo.state.audioAngleId, 'cam2');

  // 객체 입력도 허용
  const restoredFromObject = deserializeMulticamAngleState(JSON.parse(json));
  assert.deepEqual(restoredFromObject.segments, state.segments);
});

test('deserialize state: corrupt and version-mismatched input returns null', () => {
  assert.equal(deserializeMulticamAngleState('not json'), null);
  assert.equal(deserializeMulticamAngleState(null), null);
  assert.equal(deserializeMulticamAngleState({}), null);
  assert.equal(deserializeMulticamAngleState({ version: 99 }), null);
  assert.equal(deserializeMulticamAngleState({ version: MULTICAM_ANGLE_SWITCH_VERSION, group: null }), null);
  assert.equal(deserializeMulticamAngleState(JSON.stringify({
    version: MULTICAM_ANGLE_SWITCH_VERSION,
    group: { angles: [{ id: 'a', offset: NaN }, { id: 'b' }] },
    duration: 5,
  })), null);
});

test('serialize/deserialize group roundtrip and corrupt guard', () => {
  const group = createMulticamAngleGroup(makeGroup());
  const json = serializeMulticamAngleGroup(group);
  const restored = deserializeMulticamAngleGroup(json);
  assert.deepEqual(restored, group);
  assert.equal(deserializeMulticamAngleGroup('{bad'), null);
  assert.equal(deserializeMulticamAngleGroup({ version: 2, angles: [] }), null);
  assert.equal(deserializeMulticamAngleGroup({ version: MULTICAM_ANGLE_SWITCH_VERSION, angles: [] }), null);
});

test('inputs are never mutated', () => {
  const rawGroup = makeGroup();
  const snapshot = JSON.stringify(rawGroup);
  const group = createMulticamAngleGroup(rawGroup);
  addMulticamAngle(group, { id: 'cam4' });
  removeMulticamAngle(group, 'cam2');
  setMulticamAngleActive(group, 'cam1', false);
  setMulticamActiveAngle(group, 'cam2');

  const state = createMulticamAngleState(group, { duration: 10, playing: true });
  const beforeState = serializeMulticamAngleState(state);
  switchMulticamAngle(state, 'cam2', { at: 4 });
  switchMulticamAudioAngle(state, 'cam3', { at: 5 });
  undoMulticamSwitch(state);
  redoMulticamSwitch(state);

  assert.equal(JSON.stringify(rawGroup), snapshot);
  assert.equal(serializeMulticamAngleState(state), beforeState);
});
