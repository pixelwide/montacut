import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STATE_VERSION, COMMAND_NAMES, createState, setLocked, setMuted, setSolo,
  toggleField, toggleLocked, toggleMuted, toggleSolo, applyUndo, applyCommand,
  applyCommands, canEditTrack, assertEditable, fieldState, mixedDisplay,
  playbackState, isAudible, serialize, deserialize,
} from '../src/modules/track-lock-mute-solo-bulk-ui.mjs';

function baseState() {
  return createState([
    { id: 'a1', kind: 'audio' },
    { id: 'a2', kind: 'audio' },
    { id: 'a3', kind: 'audio' },
    { id: 'v1', kind: 'video' },
  ]);
}

test('선택 트랙 일괄 잠금/해제와 되돌리기', () => {
  let s = setLocked(baseState(), ['a1', 'a2'], true).state;
  assert.equal(s.tracks.find((t) => t.id === 'a1').locked, true);
  assert.equal(s.tracks.find((t) => t.id === 'a3').locked, false);

  const locked = setLocked(s, ['a1', 'a3'], true);
  s = locked.state;
  assert.deepEqual(mixedDisplay(s, ['a1', 'a2', 'a3']).locked, 'all');
  const restored = applyUndo(s, locked.undo);
  assert.equal(restored.tracks.find((t) => t.id === 'a3').locked, false);
  assert.equal(restored.tracks.find((t) => t.id === 'a1').locked, true);
  assert.equal(restored.tracks.find((t) => t.id === 'a2').locked, true);
});

test('음소거/해제와 재생 제외 판정', () => {
  let s = setMuted(baseState(), ['a2', 'a3'], true).state;
  const play = playbackState(s);
  assert.equal(play.soloActive, false);
  assert.deepEqual(play.audibleIds, ['a1', 'v1']);
  assert.deepEqual(play.excludedIds, ['a2', 'a3']);
  assert.deepEqual(play.excluded[0], { id: 'a2', reasons: ['muted'] });
  assert.equal(isAudible(s, 'a1'), true);
  assert.equal(isAudible(s, 'a2'), false);
  s = setMuted(s, ['a2', 'a3'], false).state;
  assert.deepEqual(playbackState(s).excludedIds, []);
});

test('솔로 규칙: 솔로 활성 시 비솔로 오디오만 제외, 비오디오는 유지', () => {
  const solo = setSolo(baseState(), ['a2'], true);
  const s = solo.state;
  const play = playbackState(s);
  assert.equal(play.soloActive, true);
  assert.deepEqual(play.audibleIds, ['a2', 'v1']);
  assert.deepEqual(play.excludedIds, ['a1', 'a3']);
  assert.deepEqual(play.excluded[0], { id: 'a1', reasons: ['not-solo'] });

  const released = applyUndo(s, solo.undo);
  assert.equal(playbackState(released).soloActive, false);
  assert.deepEqual(playbackState(released).audibleIds, ['a1', 'a2', 'a3', 'v1']);

  const mutedSolo = setMuted(s, ['a2'], true).state;
  const p2 = playbackState(mutedSolo);
  assert.equal(p2.soloActive, true);
  assert.deepEqual(p2.excluded.find((e) => e.id === 'a2').reasons, ['muted']);
  assert.deepEqual(p2.audibleIds, ['v1']);
});

test('혼합 상태 표시값 계산', () => {
  let s = setLocked(baseState(), ['a1'], true).state;
  s = setMuted(s, ['a1', 'a2'], true).state;
  assert.deepEqual(mixedDisplay(s, ['a1', 'a2', 'a3']), {
    locked: 'mixed', muted: 'mixed', solo: 'none',
  });
  assert.deepEqual(mixedDisplay(s, ['a1']), { locked: 'all', muted: 'all', solo: 'none' });
  assert.deepEqual(mixedDisplay(s, ['a3']), { locked: 'none', muted: 'none', solo: 'none' });
  assert.deepEqual(mixedDisplay(s, []), { locked: 'empty', muted: 'empty', solo: 'empty' });
  assert.equal(fieldState(s, ['a1', 'a2'], 'muted'), 'all');
});

test('일괄 토글: 혼합이면 전체 켜기, 전체 켜짐이면 전체 끄기', () => {
  let s = setLocked(baseState(), ['a1'], true).state;
  const on = toggleLocked(s, ['a1', 'a2']);
  assert.equal(on.state.tracks.find((t) => t.id === 'a1').locked, true);
  assert.equal(on.state.tracks.find((t) => t.id === 'a2').locked, true);
  const off = toggleLocked(on.state, ['a1', 'a2']);
  assert.equal(off.state.tracks.find((t) => t.id === 'a1').locked, false);
  assert.equal(off.state.tracks.find((t) => t.id === 'a2').locked, false);
  assert.equal(off.undo.changes.length, 2);
  assert.deepEqual(off.undo.changes.map((c) => c.prev), [true, true]);

  s = toggleMuted(baseState(), 'a1').state;
  assert.equal(s.tracks.find((t) => t.id === 'a1').muted, true);
  s = toggleSolo(s, ['a1']).state;
  assert.equal(s.tracks.find((t) => t.id === 'a1').solo, true);
  assert.equal(toggleField(baseState(), ['a1'], 'solo').state.tracks[0].solo, true);
});

test('잠긴 트랙 편집 거부 판정', () => {
  const s = setLocked(baseState(), ['a1'], true).state;
  assert.deepEqual(canEditTrack(s, 'a1'), { ok: false, reason: 'locked' });
  assert.deepEqual(canEditTrack(s, 'a2'), { ok: true, reason: null });
  assert.throws(() => assertEditable(s, 'a1'), /track is locked: a1/);
  assert.equal(assertEditable(s, 'a2'), true);
  assert.throws(() => canEditTrack(s, 'nope'), /unknown track id/);
});

test('API 명령 실행과 다중 명령 되돌리기', () => {
  assert.ok(COMMAND_NAMES.includes('toggleSolo'));
  const one = applyCommand(baseState(), { action: 'mute', ids: ['a1', 'a2'] });
  assert.deepEqual(mixedDisplay(one.state, ['a1', 'a2']).muted, 'all');
  assert.deepEqual(applyUndo(one.state, one.undo), baseState());

  const bulk = applyCommands(baseState(), [
    { action: 'lock', ids: ['a1'] },
    { action: 'solo', ids: ['a2'] },
    { action: 'toggleMute', ids: ['a2'] },
  ]);
  const t2 = bulk.state.tracks.find((t) => t.id === 'a2');
  assert.equal(t2.solo, true);
  assert.equal(t2.muted, true);
  assert.equal(bulk.undos.length, 3);
  let rolled = bulk.state;
  for (const undo of [...bulk.undos].reverse()) rolled = applyUndo(rolled, undo);
  assert.deepEqual(rolled, baseState());
  assert.throws(() => applyCommand(baseState(), { action: 'nope', ids: [] }), /unknown action/);
});

test('직렬화/역직렬화 왕복과 검증', () => {
  let s = setLocked(baseState(), ['a1'], true).state;
  s = setSolo(s, ['a2'], true).state;
  const text = serialize(s);
  const round = deserialize(text);
  assert.deepEqual(round, s);
  assert.equal(serialize(round), text);
  assert.equal(round.version, STATE_VERSION);
  assert.throws(() => deserialize('{bad'), /invalid JSON/);
  assert.throws(() => deserialize(JSON.stringify({ version: 99, tracks: [] })), /unsupported state version/);
  assert.throws(() => deserialize(JSON.stringify({ version: 1, tracks: 'x' })), /tracks must be an array/);
  assert.throws(() => deserialize(42), /must be a string/);
});

test('불변성과 입력 검증', () => {
  const original = baseState();
  const snapshot = serialize(original);
  const result = setLocked(original, ['a1'], true);
  assert.equal(serialize(original), snapshot);
  assert.notEqual(result.state, original);
  assert.equal(result.state.tracks[0].locked, true);
  result.state.tracks[0].locked = false;
  assert.equal(original.tracks[0].locked, false);
  assert.equal(result.undo.field, 'locked');

  assert.throws(() => createState([{ id: 'x' }, { id: 'x' }]), /duplicate track id: x/);
  assert.throws(() => createState([{ id: '' }]), /non-empty string/);
  assert.throws(() => setLocked(original, ['missing'], true), /unknown track id: missing/);
  assert.throws(() => toggleField(original, ['a1'], 'bogus'), /unknown field/);
  assert.throws(() => applyUndo(original, { field: 'locked' }), /changes must be an array/);
});
