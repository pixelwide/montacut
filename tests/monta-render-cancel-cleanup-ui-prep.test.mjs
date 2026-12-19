import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STATES, CLEANUP_KINDS, OPERATIONS, PLATFORM, RenderCancelError, createSession, assertSession,
  applyCommand, applyRecipe, choose, cleanupTargets, serialize, deserialize, describeOperations, normalizePath,
} from '../src/modules/monta-render-cancel-cleanup-ui-prep.mjs';

const make = (outputs = []) => createSession({ runId: 'run-1', outputs });
const rejects = (fn, code) => assert.throws(fn, (e) => e instanceof RenderCancelError && e.code === code);

test('초기 상태와 취소→정리→완료 전이', () => {
  let s = make();
  assert.equal(s.state, 'rendering');
  assert.equal(s.decision, null);
  s = applyCommand(s, { op: 'requestCancel' });
  assert.equal(s.state, 'cancel_requested');
  s = applyCommand(s, { op: 'beginCleanup' });
  assert.equal(s.state, 'cleaning');
  s = applyCommand(s, { op: 'completeCleanup' });
  assert.equal(s.state, 'completed');
  assert.ok(STATES.includes(s.state));
});

test('재시작/폐기 선택', () => {
  const canceled = applyCommand(make(), { op: 'requestCancel' });
  const restarted = choose(canceled, 'restart');
  assert.equal(restarted.state, 'rendering');
  assert.equal(restarted.decision, 'restart');
  const discarded = choose(applyCommand(canceled, { op: 'beginCleanup' }), 'discard');
  assert.equal(discarded.state, 'discarded');
  assert.equal(discarded.decision, 'discard');
  rejects(() => choose(canceled, 'maybe'), 'INVALID_CHOICE');
  rejects(() => choose(make(), 'discard'), 'INVALID_TRANSITION');
  rejects(() => choose(make(), 'restart'), 'INVALID_TRANSITION');
});

test('허용되지 않는 상태 전이 거부', () => {
  const s = make();
  rejects(() => applyCommand(s, { op: 'beginCleanup' }), 'INVALID_TRANSITION');
  rejects(() => applyCommand(s, { op: 'completeCleanup' }), 'INVALID_TRANSITION');
  rejects(() => applyCommand(s, { op: 'discard' }), 'INVALID_TRANSITION');
  const done = applyRecipe(s, [{ op: 'requestCancel' }, { op: 'beginCleanup' }, { op: 'completeCleanup' }]);
  rejects(() => applyCommand(done, { op: 'requestCancel' }), 'INVALID_TRANSITION');
  rejects(() => applyCommand(done, { op: 'completeCleanup' }), 'INVALID_TRANSITION');
});

test('잘못된 입력 거부', () => {
  rejects(() => createSession({ runId: '' }), 'INVALID_RUN_ID');
  rejects(() => createSession({ runId: 42 }), 'INVALID_RUN_ID');
  rejects(() => createSession({ runId: 'r', outputs: 'nope' }), 'INVALID_OUTPUTS');
  rejects(() => createSession({ runId: 'r', outputs: [null] }), 'INVALID_OUTPUT');
  rejects(() => createSession({ runId: 'r', outputs: [{ path: '/a', kind: 'weird' }] }), 'INVALID_KIND');
  rejects(() => createSession({ runId: 'r', outputs: [{ path: '  ', kind: 'temp' }] }), 'INVALID_PATH');
  rejects(() => createSession({ runId: 'r', outputs: [{ path: '/a\0b', kind: 'temp' }] }), 'INVALID_PATH');
  rejects(() => createSession({ runId: 'r', outputs: [{ path: '/a', kind: 'temp', bytes: -1 }] }), 'INVALID_BYTES');
  rejects(() => createSession({ runId: 'r', outputs: [{ path: '/a', kind: 'temp', bytes: NaN }] }), 'INVALID_BYTES');
  rejects(() => assertSession(null), 'INVALID_SESSION');
  rejects(() => assertSession({ ...make(), version: 2 }), 'INVALID_VERSION');
  rejects(() => assertSession({ ...make(), state: 'paused' }), 'INVALID_STATE');
  rejects(() => assertSession({ ...make(), decision: 'keep' }), 'INVALID_DECISION');
  rejects(() => assertSession({ ...make(), state: 'completed', decision: 'discard' }), 'INVALID_DECISION');
  rejects(() => applyCommand(make(), null), 'INVALID_COMMAND');
  rejects(() => applyCommand(make(), { op: 'pause' }), 'UNKNOWN_OP');
  rejects(() => applyRecipe(make(), 'requestCancel'), 'INVALID_RECIPE');
});

test('정리 대상: 임시·부분 출력만, 완료 파일 제외, 중복 제거', () => {
  const s = make([
    { path: '/out/final.mp4', kind: 'final', bytes: 100 },
    { path: '/out/final.mp4', kind: 'temp' },
    { path: '/out/render.tmp', kind: 'temp' },
    { path: '/out/render.tmp/', kind: 'temp' },
    { path: '/out/partial.mp4', kind: 'partial' },
  ]);
  assert.deepEqual(cleanupTargets(s), ['/out/partial.mp4', '/out/render.tmp']);
  assert.deepEqual(cleanupTargets(make()), []);
  assert.deepEqual(cleanupTargets(make([{ path: '/out/a.mp4', kind: 'final' }])), []);
  assert.deepEqual([...CLEANUP_KINDS], ['temp', 'partial']);
});

test('직렬화 왕복과 손상 입력 거부', () => {
  const s = applyRecipe(make([{ path: '/out/a.tmp', kind: 'temp', bytes: 12 }, { path: '/out/a.mp4', kind: 'final' }]), [
    { op: 'requestCancel' }, { op: 'beginCleanup' },
  ]);
  const json = serialize(s);
  assert.deepEqual(deserialize(json), s);
  assert.equal(serialize(deserialize(json)), json);
  rejects(() => deserialize('{not json'), 'INVALID_SERIALIZED');
  rejects(() => deserialize(123), 'INVALID_SERIALIZED');
  rejects(() => deserialize(JSON.stringify({ ...s, state: 'bogus' })), 'INVALID_STATE');
  rejects(() => deserialize(JSON.stringify({ ...s, outputs: [{ path: '/x', kind: 'x' }] })), 'INVALID_KIND');
});

test('AI API·레시피 연산 지시와 플랫폼 경계', () => {
  assert.deepEqual(OPERATIONS.map((o) => o.op), ['requestCancel', 'beginCleanup', 'completeCleanup', 'restart', 'discard']);
  const ops = describeOperations();
  ops[0].from.push('x');
  assert.deepEqual(OPERATIONS[0].from, ['rendering']);
  const s = applyRecipe(make(), [{ op: 'requestCancel' }, { op: 'beginCleanup' }, { op: 'discard' }]);
  assert.equal(s.state, 'discarded');
  assert.equal(PLATFORM.pathBoundary, 'normalizePath');
  assert.equal(normalizePath('/out//a/'), '/out/a');
  assert.equal(normalizePath('C:\\out\\a.tmp'), 'C:/out/a.tmp');
});
