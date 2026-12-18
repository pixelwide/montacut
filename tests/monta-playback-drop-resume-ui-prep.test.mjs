import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STATES, ACTIONS, OPERATIONS, PLATFORM, PlaybackDropError, createSession, assertSession,
  applyCommand, applyRecipe, restorePlan, serialize, deserialize, describeOperations, normalizePosition,
} from '../src/modules/monta-playback-drop-resume-ui-prep.mjs';

const make = () => createSession({ dragId: 'drag-1' });
const begin = (s, playing, position) => applyCommand(s, { op: 'beginDrag', playing, position });
const rejects = (fn, code) => assert.throws(fn, (e) => e instanceof PlaybackDropError && e.code === code);

test('초기 상태와 드래그 시작 시 스냅샷 기록·일시정지', () => {
  const idle = make();
  assert.equal(idle.state, 'idle');
  assert.equal(idle.wasPlaying, null);
  assert.equal(idle.originPosition, null);
  assert.ok(STATES.includes(idle.state));
  const drag = begin(idle, true, 12.5);
  assert.equal(drag.state, 'dragging');
  assert.equal(drag.wasPlaying, true);
  assert.equal(drag.originPosition, 12.5);
  assert.equal(drag.playing, false); // 드래그 중 일시정지
  assert.equal(drag.position, 12.5);
  rejects(() => restorePlan(idle), 'NOT_SETTLED');
});

test('드롭 성공: 현재 위치 유지 + 드래그 전 재생 상태에 따른 재개 판정', () => {
  const played = applyCommand(begin(make(), true, 5), { op: 'completeDrop' });
  assert.equal(played.state, 'dropped');
  assert.equal(played.position, 5);
  assert.equal(played.playing, true);
  assert.deepEqual(restorePlan(played), { action: 'resume', playing: true, position: 5, restored: false });
  const paused = applyCommand(begin(make(), false, 7), { op: 'completeDrop' });
  assert.equal(paused.playing, false);
  assert.deepEqual(restorePlan(paused), { action: 'stay_paused', playing: false, position: 7, restored: false });
  // 드래그 중 seek 로 이동한 위치는 드롭 시 유지된다
  const moved = applyRecipe(make(), [
    { op: 'beginDrag', playing: true, position: 2 },
    { op: 'seek', position: 9.25 },
    { op: 'completeDrop' },
  ]);
  assert.equal(moved.position, 9.25);
  assert.equal(moved.playing, true);
  assert.equal(moved.drops, 1);
});

test('드롭 취소: 원위치·원래 재생 상태 복구', () => {
  const s = applyRecipe(make(), [
    { op: 'beginDrag', playing: true, position: 3.5 },
    { op: 'seek', position: 8 },
    { op: 'cancelDrag' },
  ]);
  assert.equal(s.state, 'cancelled');
  assert.equal(s.position, 3.5);
  assert.equal(s.playing, true);
  assert.deepEqual(restorePlan(s), { action: 'resume', playing: true, position: 3.5, restored: true });
  const paused = applyRecipe(make(), [
    { op: 'beginDrag', playing: false, position: 4 },
    { op: 'seek', position: 1 },
    { op: 'cancelDrag' },
  ]);
  assert.equal(paused.position, 4);
  assert.equal(paused.playing, false);
  assert.equal(paused.drops, 0);
  assert.deepEqual([...ACTIONS], ['resume', 'stay_paused']);
});

test('연속 드래그 허용과 중복 시작 거부', () => {
  const first = applyCommand(begin(make(), true, 1), { op: 'completeDrop' });
  const second = begin(first, false, 6); // 드롭 후 새 드래그
  assert.equal(second.state, 'dragging');
  assert.equal(second.wasPlaying, false);
  assert.equal(second.originPosition, 6);
  rejects(() => begin(second, true, 2), 'ALREADY_DRAGGING');
  const cancelled = applyCommand(begin(make(), true, 1), { op: 'cancelDrag' });
  const third = begin(cancelled, true, 0);
  assert.equal(third.state, 'dragging');
  assert.equal(third.wasPlaying, true);
  rejects(() => applyCommand(make(), { op: 'seek', position: 1 }), 'INVALID_TRANSITION');
  rejects(() => applyCommand(make(), { op: 'completeDrop' }), 'INVALID_TRANSITION');
  rejects(() => applyCommand(make(), { op: 'cancelDrag' }), 'INVALID_TRANSITION');
  rejects(() => applyCommand(second, { op: 'seek', position: -1 }), 'INVALID_POSITION');
});

test('잘못된 입력 거부', () => {
  rejects(() => createSession({ dragId: '' }), 'INVALID_DRAG_ID');
  rejects(() => createSession({ dragId: 42 }), 'INVALID_DRAG_ID');
  rejects(() => createSession({ dragId: 'd', position: -1 }), 'INVALID_POSITION');
  rejects(() => createSession({ dragId: 'd', position: NaN }), 'INVALID_POSITION');
  rejects(() => createSession({ dragId: 'd', playing: 'yes' }), 'INVALID_PLAYING');
  rejects(() => assertSession(null), 'INVALID_SESSION');
  rejects(() => assertSession({ ...make(), version: 2 }), 'INVALID_VERSION');
  rejects(() => assertSession({ ...make(), state: 'paused' }), 'INVALID_STATE');
  rejects(() => assertSession({ ...make(), wasPlaying: true }), 'INVALID_SNAPSHOT');
  rejects(() => assertSession({ ...make(), state: 'dragging', wasPlaying: true, originPosition: 1, playing: true }), 'INVALID_PLAYING');
  rejects(() => assertSession({ ...make(), state: 'dragging', wasPlaying: 'yes', originPosition: 1 }), 'INVALID_SNAPSHOT');
  rejects(() => assertSession({ ...make(), state: 'dropped', wasPlaying: true, originPosition: -2 }), 'INVALID_POSITION');
  rejects(() => assertSession({ ...make(), drops: 1.5 }), 'INVALID_DROPS');
  rejects(() => begin(make(), 'true', 1), 'INVALID_PLAYING');
  rejects(() => begin(make(), true, Infinity), 'INVALID_POSITION');
  rejects(() => applyCommand(make(), null), 'INVALID_COMMAND');
  rejects(() => applyCommand(make(), { op: 'pause' }), 'UNKNOWN_OP');
  rejects(() => applyRecipe(make(), 'beginDrag'), 'INVALID_RECIPE');
});

test('직렬화 왕복과 손상 입력 거부', () => {
  const s = applyRecipe(make(), [{ op: 'beginDrag', playing: true, position: 2.5 }, { op: 'seek', position: 6 }, { op: 'completeDrop' }]);
  const json = serialize(s);
  assert.deepEqual(deserialize(json), s);
  assert.equal(serialize(deserialize(json)), json);
  const dragging = begin(make(), false, 1.23456789);
  assert.equal(dragging.position, 1.234568);
  assert.deepEqual(deserialize(serialize(dragging)), dragging);
  rejects(() => deserialize('{not json'), 'INVALID_SERIALIZED');
  rejects(() => deserialize(123), 'INVALID_SERIALIZED');
  rejects(() => deserialize(JSON.stringify({ ...s, state: 'bogus' })), 'INVALID_STATE');
  rejects(() => deserialize(JSON.stringify({ ...s, originPosition: null })), 'INVALID_POSITION');
  rejects(() => deserialize(JSON.stringify({ ...s, playing: 'yes' })), 'INVALID_PLAYING');
});

test('AI API·레시피 연산 지시와 플랫폼 경계', () => {
  assert.deepEqual(OPERATIONS.map((o) => o.op), ['beginDrag', 'seek', 'completeDrop', 'cancelDrag']);
  const ops = describeOperations();
  ops[0].from.push('x');
  ops[0].params.push('x');
  assert.deepEqual(OPERATIONS[0].from, ['idle', 'dropped', 'cancelled']);
  assert.deepEqual(OPERATIONS[0].params, ['playing', 'position']);
  const s = applyRecipe(make(), [{ op: 'beginDrag', playing: true, position: 1 }, { op: 'seek', position: 2 }, { op: 'cancelDrag' }]);
  assert.equal(s.position, 1);
  assert.equal(s.playing, true);
  assert.equal(PLATFORM.positionBoundary, 'normalizePosition');
  assert.equal(normalizePosition(1.0000004), 1);
  rejects(() => normalizePosition('1'), 'INVALID_POSITION');
});
