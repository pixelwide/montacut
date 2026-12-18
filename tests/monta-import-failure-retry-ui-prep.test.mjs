import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STATES, REASONS, REASON_LABELS, createQueue, classifyFailure, normalizeFileName,
  addFailure, retry, finishRetry, abandon, retryAll, applyAction, runRecipe,
  serialize, deserialize, countByState,
} from '../src/modules/monta-import-failure-retry-ui-prep.mjs';

const add = (q, fileName, extra = {}) => {
  const r = addFailure(q, { fileName, ...extra });
  assert.equal(r.ok, true, r.error);
  return r.queue;
};
const withItems = () => {
  let q = createQueue();
  q = add(q, 'a.mp4', { size: 10, error: 'network timeout' });
  q = add(q, 'b.mov', { size: 20, error: 'permission denied' });
  q = add(q, 'c.wav', { size: 30, error: 'unsupported codec' });
  return q;
};
test('실패 사유 분류와 한국어 라벨', () => {
  assert.equal(classifyFailure({ code: 'ECONNRESET', message: 'network timeout' }), REASONS.NETWORK);
  assert.equal(classifyFailure('EACCES permission denied'), REASONS.PERMISSION);
  assert.equal(classifyFailure('unsupported format'), REASONS.UNSUPPORTED_FORMAT);
  assert.equal(classifyFailure('corrupt file header'), REASONS.CORRUPT_FILE);
  assert.equal(classifyFailure('ENOSPC disk full'), REASONS.STORAGE_FULL);
  assert.equal(classifyFailure('duplicate entry'), REASONS.DUPLICATE);
  assert.equal(classifyFailure('boom'), REASONS.UNKNOWN);
  for (const r of Object.values(REASONS)) assert.ok(REASON_LABELS[r]);
});
test('파일명 정규화와 중복 파일 거부', () => {
  assert.equal(normalizeFileName('  dir\\sub\\A.mp4 '), 'A.mp4');
  const q = add(createQueue(), 'dir/A.mp4', { size: 10 });
  const dup = addFailure(q, { fileName: 'other\\a.MP4', size: 10 });
  assert.equal(dup.ok, false);
  assert.equal(dup.error, 'duplicate_file');
  assert.equal(q.items.length, 1);
  assert.equal(addFailure(q, { fileName: '', size: 1 }).error, 'invalid_file_name');
  assert.equal(addFailure(q, { fileName: 'x.mp4', size: -1 }).error, 'invalid_size');
  assert.equal(addFailure(q, { fileName: 'a.mp4', size: 11 }).ok, true);
});
test('상태 전이: 대기→재시도중→성공/대기, 잘못된 전이 거부', () => {
  const q = withItems();
  const id = q.items[0].id;
  assert.equal(finishRetry(q, id, { ok: true }).error, 'invalid_transition');
  const r = retry(q, id);
  assert.equal(r.ok, true);
  assert.equal(r.queue.items[0].state, STATES.RETRYING);
  assert.equal(r.queue.items[0].attempts, 1);
  assert.equal(retry(r.queue, id).error, 'invalid_transition');
  const ab = abandon(r.queue, id);
  assert.equal(ab.queue.items[0].state, STATES.ABANDONED);
  assert.equal(abandon(ab.queue, id).error, 'invalid_transition');
  assert.equal(retry(ab.queue, id).error, 'invalid_transition');
  const done = finishRetry(r.queue, id, { ok: true });
  assert.equal(done.queue.items[0].state, STATES.SUCCEEDED);
  assert.equal(done.queue.items[0].lastError, '');
  assert.equal(retry(done.queue, id).error, 'invalid_transition');
  const id2 = q.items[1].id;
  const r2 = retry(q, id2);
  const failed = finishRetry(r2.queue, id2, { ok: false, error: 'disk full' });
  assert.equal(failed.queue.items[1].state, STATES.PENDING);
  assert.equal(failed.queue.items[1].reason, REASONS.STORAGE_FULL);
  assert.equal(failed.queue.items[1].attempts, 1);
  assert.equal(finishRetry(failed.queue, id2, { ok: false }).error, 'invalid_transition');
});
test('원본 불변성과 건너뛰기(포기)', () => {
  const q = withItems();
  const snapshot = JSON.stringify(q);
  const id = q.items[0].id;
  const r = abandon(q, id);
  assert.equal(r.queue.items[0].state, STATES.ABANDONED);
  assert.equal(JSON.stringify(q), snapshot);
  assert.equal(abandon(q, 'nope').error, 'unknown_item');
});
test('일괄 재시도는 선택 순서와 무관하게 큐 순서를 따른다', () => {
  let q = withItems();
  const [a, b, c] = q.items.map((i) => i.id);
  q = abandon(q, b).queue;
  q = finishRetry(retry(q, c).queue, c, { ok: true }).queue;
  const r = retryAll(q, [c, a]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.retried, [a]);
  assert.equal(r.queue.items[0].state, STATES.RETRYING);
  assert.equal(r.queue.items[1].state, STATES.ABANDONED);
  assert.equal(r.queue.items[2].state, STATES.SUCCEEDED);
  const all = withItems();
  const ordered = retryAll(all, [all.items[2].id, all.items[0].id, all.items[1].id]);
  assert.deepEqual(ordered.retried, all.items.map((i) => i.id));
  assert.equal(retryAll(all, ['missing']).error, 'unknown_item');
  assert.equal(retryAll(all, 'bad').error, 'invalid_ids');
  assert.deepEqual(countByState(ordered.queue), { pending: 0, retrying: 3, succeeded: 0, abandoned: 0 });
});
test('직렬화 왕복과 잘못된 입력 거부', () => {
  let q = withItems();
  q = abandon(q, q.items[0].id).queue;
  const s = serialize(q);
  assert.equal(s.ok, true);
  const d = deserialize(s.queue);
  assert.equal(d.ok, true);
  assert.deepEqual(d.queue, q);
  assert.equal(deserialize('{bad').error, 'invalid_json');
  assert.equal(deserialize('{}').error, 'unsupported_version');
  assert.equal(deserialize(JSON.stringify({ ...q, items: 'x' })).error, 'invalid_items');
  const mut = (fn) => { const c = structuredClone(q); fn(c); return deserialize(JSON.stringify(c)).error; };
  assert.equal(mut((c) => { c.items[0].state = 'paused'; }), 'invalid_state');
  assert.equal(mut((c) => { c.items[0].reason = 'mystery'; }), 'invalid_reason');
  assert.equal(mut((c) => { c.items.push({ ...c.items[0], id: 'item-99' }); }), 'duplicate_file');
  assert.equal(mut((c) => { c.items.push({ ...c.items[1], id: c.items[0].id, key: 'other|1' }); }), 'duplicate_id');
  assert.equal(mut((c) => { c.items[0].attempts = -1; }), 'invalid_attempts');
  assert.equal(mut((c) => { c.nextId = 0; }), 'invalid_next_id');
  assert.equal(deserialize(null).error, 'invalid_json');
});
test('액션/레시피로 동일 연산 지시 및 실패 지점 보고', () => {
  const q = createQueue();
  const recipe = [
    { type: 'add_failure', item: { fileName: 'x.mp4', size: 5, error: 'timeout' } },
    { type: 'add_failure', item: { fileName: 'y.mp4', size: 6, error: 'permission denied' } },
    { type: 'retry_all' },
    { type: 'finish_retry', id: 'item-1', ok: true },
    { type: 'finish_retry', id: 'item-2', ok: false, error: 'network error' },
    { type: 'abandon', id: 'item-2' },
  ];
  const run = runRecipe(q, recipe);
  assert.equal(run.ok, true);
  assert.deepEqual(countByState(run.queue), { pending: 0, retrying: 0, succeeded: 1, abandoned: 1 });
  assert.equal(run.queue.items[1].attempts, 1);
  const single = applyAction(q, recipe[0]);
  assert.equal(single.ok, true);
  assert.equal(single.queue.items[0].reason, REASONS.NETWORK);
  assert.equal(applyAction(q, { type: 'nope' }).error, 'unknown_action');
  assert.equal(applyAction(q, null).error, 'invalid_action');
  const stopped = runRecipe(q, [recipe[0], { type: 'retry', id: 'missing' }]);
  assert.equal(stopped.ok, false);
  assert.equal(stopped.step, 1);
  assert.equal(stopped.error, 'unknown_item');
  assert.equal(stopped.queue.items.length, 1);
  assert.equal(runRecipe(q, 'bad').error, 'invalid_actions');
  assert.equal(applyAction(q, { type: 'retry_all', ids: [1] }).error, 'invalid_ids');
});
