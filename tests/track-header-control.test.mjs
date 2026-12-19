import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRACK_FLAGS,
  EDIT_COMMANDS,
  MIN_TRACK_HEIGHT,
  MAX_TRACK_HEIGHT,
  DEFAULT_TRACK_HEIGHT,
  COLLAPSED_TRACK_HEIGHT,
  REASONS,
  createTrack,
  createState,
  getTrack,
  setTrackFlag,
  toggleTrackFlag,
  toggleLocked,
  toggleMuted,
  toggleHidden,
  toggleSolo,
  resolveEffectiveMute,
  isEffectivelyMuted,
  checkEditCommand,
  clampHeight,
  setTrackHeight,
  setCollapsed,
  toggleCollapsed,
  totalTrackHeight,
  moveTrack,
} from '../src/modules/track-header-control.mjs';

const makeState = () =>
  createState([
    { id: 'v1', kind: 'video' },
    { id: 'v2', kind: 'video' },
    { id: 'a1', kind: 'audio' },
    { id: 'a2', kind: 'audio' },
  ]);

test('createTrack normalizes defaults and clamps height', () => {
  const track = createTrack({ id: 't1', kind: 'audio', height: 9999 });
  assert.equal(track.kind, 'audio');
  assert.equal(track.locked, false);
  assert.equal(track.muted, false);
  assert.equal(track.hidden, false);
  assert.equal(track.solo, false);
  assert.equal(track.height, MAX_TRACK_HEIGHT);
  assert.equal(track.collapsed, false);

  const low = createTrack({ id: 't2', height: 1 });
  assert.equal(low.height, MIN_TRACK_HEIGHT);
  assert.equal(createTrack({ id: 't3', height: NaN }).height, DEFAULT_TRACK_HEIGHT);
  assert.equal(createTrack({ id: 't4', kind: 'bogus' }).kind, 'video');
});

test('createState handles non-array input safely', () => {
  assert.deepEqual(createState(null).tracks, []);
  assert.deepEqual(createState(undefined).tracks, []);
  assert.equal(createState([{ id: 'a', kind: 'audio' }]).tracks.length, 1);
});

test('toggleLocked flips only the locked flag and is immutable', () => {
  const state = makeState();
  const result = toggleLocked(state, 'v1');
  assert.equal(result.ok, true);
  assert.equal(result.track.locked, true);
  assert.equal(getTrack(result.state, 'v1').locked, true);
  assert.equal(getTrack(state, 'v1').locked, false);
  assert.equal(getTrack(result.state, 'v2').locked, false);

  const back = toggleLocked(result.state, 'v1');
  assert.equal(getTrack(back.state, 'v1').locked, false);
});

test('toggleMuted, toggleHidden, toggleSolo toggle their own flags', () => {
  let state = makeState();
  state = toggleMuted(state, 'a1').state;
  assert.equal(getTrack(state, 'a1').muted, true);
  assert.equal(getTrack(state, 'a1').locked, false);

  state = toggleHidden(state, 'v2').state;
  assert.equal(getTrack(state, 'v2').hidden, true);
  assert.equal(getTrack(state, 'v2').muted, false);

  state = toggleSolo(state, 'a2').state;
  assert.equal(getTrack(state, 'a2').solo, true);
});

test('setTrackFlag supports every flag and rejects unknown flags', () => {
  let state = makeState();
  for (const flag of TRACK_FLAGS) {
    const res = setTrackFlag(state, 'v1', flag, true);
    assert.equal(res.ok, true);
    assert.equal(res.track[flag], true);
    state = res.state;
  }
  const bad = setTrackFlag(state, 'v1', 'exploded', true);
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, REASONS.INVALID_FLAG);
  assert.equal(getTrack(bad.state, 'v1').exploded, undefined);
});

test('flag toggles on missing track report track-not-found and keep state', () => {
  const state = makeState();
  const res = toggleTrackFlag(state, 'nope', 'muted');
  assert.equal(res.ok, false);
  assert.equal(res.reason, REASONS.TRACK_NOT_FOUND);
  assert.deepEqual(res.state, state);
});

test('own mute is reported by resolveEffectiveMute', () => {
  let state = makeState();
  state = toggleMuted(state, 'v1').state;
  const map = resolveEffectiveMute(state);
  assert.equal(map.v1.muted, true);
  assert.equal(map.v1.reason, 'track-muted');
  assert.equal(map.v2.muted, false);
  assert.equal(map.a1.muted, false);
  assert.equal(isEffectivelyMuted(state, 'v1'), true);
  assert.equal(isEffectivelyMuted(state, 'v2'), false);
});

test('audio solo mutes only other audio tracks, not video tracks', () => {
  let state = makeState();
  state = toggleSolo(state, 'a1').state;
  const map = resolveEffectiveMute(state);

  assert.equal(map.a1.muted, false);
  assert.equal(map.a1.reason, 'none');
  assert.equal(map.a2.muted, true);
  assert.equal(map.a2.reason, 'solo-audio');
  assert.equal(map.v1.muted, false);
  assert.equal(map.v2.muted, false);
  assert.equal(map.a2.kind, 'audio');
});

test('video solo mutes only other video tracks, not audio tracks', () => {
  let state = makeState();
  state = toggleSolo(state, 'v1').state;
  const map = resolveEffectiveMute(state);

  assert.equal(map.v1.muted, false);
  assert.equal(map.v2.muted, true);
  assert.equal(map.v2.reason, 'solo-video');
  assert.equal(map.a1.muted, false);
  assert.equal(map.a2.muted, false);
});

test('multiple solo tracks of the same kind stay audible together', () => {
  let state = makeState();
  state = toggleSolo(state, 'a1').state;
  state = toggleSolo(state, 'a2').state;
  const map = resolveEffectiveMute(state);
  assert.equal(map.a1.muted, false);
  assert.equal(map.a2.muted, false);
  assert.equal(map.v1.muted, false);
});

test('simultaneous audio and video solo are scoped independently', () => {
  let state = makeState();
  state = toggleSolo(state, 'a1').state;
  state = toggleSolo(state, 'v2').state;
  const map = resolveEffectiveMute(state);

  assert.equal(map.a1.muted, false);
  assert.equal(map.a2.muted, true);
  assert.equal(map.v2.muted, false);
  assert.equal(map.v1.muted, true);
});

test('own mute still applies to a soloed track', () => {
  let state = makeState();
  state = toggleSolo(state, 'a1').state;
  state = toggleMuted(state, 'a1').state;
  const map = resolveEffectiveMute(state);
  assert.equal(map.a1.muted, true);
  assert.equal(map.a1.reason, 'track-muted');
  assert.equal(map.a2.muted, true);
});

test('hidden flag is independent from mute and solo', () => {
  let state = makeState();
  state = toggleHidden(state, 'v1').state;
  const map = resolveEffectiveMute(state);
  assert.equal(map.v1.muted, false);
  assert.equal(getTrack(state, 'v1').hidden, true);
});

test('checkEditCommand allows move/delete/trim on unlocked tracks', () => {
  const state = makeState();
  for (const command of EDIT_COMMANDS) {
    const res = checkEditCommand(state, 'v1', command);
    assert.equal(res.allowed, true);
    assert.equal(res.reason, REASONS.OK);
    assert.equal(res.command, command);
  }
});

test('checkEditCommand rejects move/delete/trim on locked track with reason', () => {
  const state = toggleLocked(makeState(), 'a1').state;
  for (const command of ['move', 'delete', 'trim']) {
    const res = checkEditCommand(state, 'a1', command);
    assert.equal(res.allowed, false);
    assert.equal(res.reason, REASONS.TRACK_LOCKED);
    assert.equal(res.trackId, 'a1');
  }
  assert.equal(checkEditCommand(state, 'v1', 'move').allowed, true);
});

test('checkEditCommand rejects unknown track and unsupported command', () => {
  const state = makeState();
  const missing = checkEditCommand(state, 'ghost', 'move');
  assert.equal(missing.allowed, false);
  assert.equal(missing.reason, REASONS.TRACK_NOT_FOUND);

  const unsupported = checkEditCommand(state, 'v1', 'explode');
  assert.equal(unsupported.allowed, false);
  assert.equal(unsupported.reason, REASONS.UNSUPPORTED_COMMAND);
});

test('clampHeight bounds values and falls back on NaN', () => {
  assert.equal(clampHeight(-10), MIN_TRACK_HEIGHT);
  assert.equal(clampHeight(10), MIN_TRACK_HEIGHT);
  assert.equal(clampHeight(120), 120);
  assert.equal(clampHeight(1000), MAX_TRACK_HEIGHT);
  assert.equal(clampHeight(NaN), DEFAULT_TRACK_HEIGHT);
});

test('setTrackHeight clamps and rejects invalid input', () => {
  let state = makeState();
  const up = setTrackHeight(state, 'v1', 9999);
  assert.equal(up.ok, true);
  assert.equal(up.track.height, MAX_TRACK_HEIGHT);
  state = up.state;

  const down = setTrackHeight(state, 'v1', 1);
  assert.equal(down.ok, true);
  assert.equal(down.track.height, MIN_TRACK_HEIGHT);
  assert.equal(down.track.collapsed, true);

  const nan = setTrackHeight(down.state, 'v1', NaN);
  assert.equal(nan.ok, false);
  assert.equal(nan.reason, REASONS.INVALID_HEIGHT);
  assert.equal(getTrack(nan.state, 'v1').height, MIN_TRACK_HEIGHT);

  const missing = setTrackHeight(down.state, 'ghost', 100);
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, REASONS.TRACK_NOT_FOUND);
});

test('collapse shrinks to minimum and expand restores previous height', () => {
  let state = makeState();
  state = setTrackHeight(state, 'v1', 150).state;
  const collapsed = setCollapsed(state, 'v1', true);
  assert.equal(collapsed.ok, true);
  assert.equal(collapsed.track.height, COLLAPSED_TRACK_HEIGHT);
  assert.equal(collapsed.track.collapsed, true);
  assert.equal(collapsed.track.expandedHeight, 150);

  const expanded = setCollapsed(collapsed.state, 'v1', false);
  assert.equal(expanded.track.height, 150);
  assert.equal(expanded.track.collapsed, false);
});

test('toggleCollapsed flips state and missing track is safe', () => {
  let state = makeState();
  const first = toggleCollapsed(state, 'a1');
  assert.equal(first.track.collapsed, true);
  assert.equal(first.track.height, COLLAPSED_TRACK_HEIGHT);

  const second = toggleCollapsed(first.state, 'a1');
  assert.equal(second.track.collapsed, false);
  assert.equal(second.track.height, DEFAULT_TRACK_HEIGHT);

  const missing = toggleCollapsed(second.state, 'ghost');
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, REASONS.TRACK_NOT_FOUND);
});

test('collapsing an already collapsed track keeps stored expanded height', () => {
  let state = makeState();
  state = setTrackHeight(state, 'v1', 180).state;
  state = setCollapsed(state, 'v1', true).state;
  state = setCollapsed(state, 'v1', true).state;
  const expanded = setCollapsed(state, 'v1', false);
  assert.equal(expanded.track.height, 180);
});

test('totalTrackHeight sums heights and can exclude hidden tracks', () => {
  let state = createState([
    { id: 'v1', height: 100 },
    { id: 'v2', height: 60 },
    { id: 'a1', height: 80 },
  ]);
  assert.equal(totalTrackHeight(state), 240);

  state = toggleHidden(state, 'v2').state;
  assert.equal(totalTrackHeight(state), 240);
  assert.equal(totalTrackHeight(state, { visibleOnly: true }), 180);

  state = setTrackHeight(state, 'v1', 9999).state;
  assert.equal(totalTrackHeight(state), MAX_TRACK_HEIGHT + 60 + 80);
});

test('totalTrackHeight handles empty and malformed state', () => {
  assert.equal(totalTrackHeight(createState([])), 0);
  assert.equal(totalTrackHeight(null), 0);
});

test('moveTrack moves a track down and reports changed list', () => {
  const state = makeState();
  const res = moveTrack(state, 'v1', 1);
  assert.equal(res.ok, true);
  assert.equal(res.reason, REASONS.OK);
  assert.deepEqual(res.state.tracks.map((t) => t.id), ['v2', 'v1', 'a1', 'a2']);
  assert.deepEqual(res.changed, [
    { id: 'v2', from: 1, to: 0 },
    { id: 'v1', from: 0, to: 1 },
  ]);
  // original untouched
  assert.deepEqual(state.tracks.map((t) => t.id), ['v1', 'v2', 'a1', 'a2']);
});

test('moveTrack moves a track up and handles multi-step delta', () => {
  const state = makeState();
  const up = moveTrack(state, 'a2', -1);
  assert.deepEqual(up.state.tracks.map((t) => t.id), ['v1', 'v2', 'a2', 'a1']);

  const jump = moveTrack(state, 'a2', -3);
  assert.equal(jump.ok, true);
  assert.deepEqual(jump.state.tracks.map((t) => t.id), ['a2', 'v1', 'v2', 'a1']);
  assert.equal(jump.changed.length, 4);
});

test('moveTrack clamps at boundaries and reports boundary without changes', () => {
  const state = makeState();
  const top = moveTrack(state, 'v1', -1);
  assert.equal(top.ok, false);
  assert.equal(top.reason, REASONS.BOUNDARY);
  assert.deepEqual(top.changed, []);
  assert.deepEqual(top.state.tracks.map((t) => t.id), ['v1', 'v2', 'a1', 'a2']);

  const bottom = moveTrack(state, 'a2', 1);
  assert.equal(bottom.ok, false);
  assert.equal(bottom.reason, REASONS.BOUNDARY);
  assert.deepEqual(bottom.changed, []);

  const far = moveTrack(state, 'v1', 99);
  assert.equal(far.ok, true);
  assert.deepEqual(far.state.tracks.map((t) => t.id), ['v2', 'a1', 'a2', 'v1']);
});

test('moveTrack rejects missing id, NaN and non-finite deltas', () => {
  const state = makeState();
  const missing = moveTrack(state, 'ghost', 1);
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, REASONS.TRACK_NOT_FOUND);
  assert.deepEqual(missing.changed, []);

  for (const bad of [NaN, Infinity, -Infinity, undefined, '1']) {
    const res = moveTrack(state, 'v1', bad);
    assert.equal(res.ok, false);
    assert.equal(res.reason, REASONS.INVALID_DELTA);
    assert.deepEqual(res.changed, []);
    assert.deepEqual(res.state.tracks.map((t) => t.id), ['v1', 'v2', 'a1', 'a2']);
  }
});

test('moveTrack on empty state is safe', () => {
  const res = moveTrack(createState([]), 'v1', 1);
  assert.equal(res.ok, false);
  assert.equal(res.reason, REASONS.TRACK_NOT_FOUND);
});

test('state stays JSON-serializable for API/tool bridging', () => {
  let state = makeState();
  state = toggleSolo(state, 'a1').state;
  state = setTrackHeight(state, 'v1', 120).state;
  const roundTripped = JSON.parse(JSON.stringify(state));
  assert.deepEqual(resolveEffectiveMute(roundTripped), resolveEffectiveMute(state));
  assert.equal(totalTrackHeight(roundTripped), totalTrackHeight(state));
});
