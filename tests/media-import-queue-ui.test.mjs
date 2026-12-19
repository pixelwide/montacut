import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STATES,
  DECISIONS,
  STATE_VALUES,
  QueueError,
  createQueue,
  addItem,
  getItem,
  moveItem,
  startItem,
  updateProgress,
  pauseItem,
  resumeItem,
  cancelItem,
  failItem,
  retryItem,
  markConflict,
  resolveConflict,
  resolveAllConflicts,
  getSummary,
  serializeQueue,
  deserializeQueue,
  queueToObject,
  queueFromObject,
  applyQueueAction,
} from '../src/modules/media-import-queue-ui.mjs';

const errCode = (code) => (error) => error instanceof QueueError && error.code === code;

function addBase(queue, overrides = {}, options = {}) {
  return addItem(
    queue,
    {
      name: 'clip.mp4',
      path: '/src/clip.mp4',
      size: 1024,
      kind: 'video',
      ...overrides,
    },
    options,
  );
}

function seedOne(overrides = {}) {
  const q = addBase(createQueue(), overrides);
  return { q, id: q.items[0].id };
}

test('createQueue returns empty versioned queue', () => {
  const q = createQueue();
  assert.deepEqual(q, { version: 1, nextId: 1, items: [] });
});

test('empty queue summary is all zero', () => {
  assert.deepEqual(getSummary(createQueue()), {
    total: 0,
    remaining: 0,
    progress: 0,
    counts: {
      pending: 0,
      running: 0,
      paused: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
      conflict: 0,
    },
  });
});

test('addItem creates pending item with defaults', () => {
  const q = addBase(createQueue());
  assert.equal(q.items.length, 1);
  assert.equal(q.nextId, 2);
  const item = q.items[0];
  assert.equal(item.id, 'item-1');
  assert.equal(item.state, STATES.PENDING);
  assert.equal(item.progress, 0);
  assert.equal(item.attempts, 0);
  assert.equal(item.maxAttempts, 3);
  assert.equal(item.decision, null);
  assert.equal(item.resolvedName, null);
  assert.equal(item.conflictName, null);
  assert.equal(item.error, null);
});

test('addItem supports explicit id and defaults path/kind/size', () => {
  const q = addItem(createQueue(), { id: 'custom', name: 'song.wav' });
  assert.equal(q.items[0].id, 'custom');
  assert.equal(q.items[0].path, 'song.wav');
  assert.equal(q.items[0].kind, 'other');
  assert.equal(q.items[0].size, 0);
  assert.equal(q.nextId, 1);
});

test('addItem rejects duplicate path', () => {
  const q = addBase(createQueue());
  assert.throws(
    () => addBase(q, { name: 'other.mp4' }),
    errCode('DUPLICATE_PATH'),
  );
});

test('addItem rejects duplicate id', () => {
  const q = addBase(createQueue(), { id: 'a' });
  assert.throws(
    () => addBase(q, { id: 'a', path: '/src/b.mp4', name: 'b.mp4' }),
    errCode('DUPLICATE_ID'),
  );
});

test('addItem rejects invalid inputs', () => {
  const q = createQueue();
  assert.throws(() => addItem(q, null), errCode('INVALID_INPUT'));
  assert.throws(() => addItem(q, { name: '' }), errCode('INVALID_INPUT'));
  assert.throws(() => addItem(q, { name: 'a', path: '' }), errCode('INVALID_INPUT'));
  assert.throws(() => addItem(q, { name: 'a', size: -1 }), errCode('INVALID_INPUT'));
  assert.throws(() => addItem(q, { name: 'a', size: Number.NaN }), errCode('INVALID_INPUT'));
  assert.throws(() => addItem(q, { name: 'a', kind: '' }), errCode('INVALID_INPUT'));
  assert.throws(() => addItem(q, { name: 'a', maxAttempts: 0 }), errCode('INVALID_INPUT'));
});

test('addItem enters conflict when name matches existingNames', () => {
  const q = addBase(createQueue(), {}, { existingNames: ['clip.mp4'] });
  assert.equal(q.items[0].state, STATES.CONFLICT);
  assert.equal(q.items[0].conflictName, 'clip.mp4');
});

test('addItem enters conflict when name matches queued item', () => {
  let q = addBase(createQueue());
  q = addBase(q, { path: '/src/clip2.mp4' });
  assert.equal(q.items[1].state, STATES.CONFLICT);
  assert.equal(q.items[1].conflictName, 'clip.mp4');
});

test('addItem does not conflict with cancelled item name', () => {
  let { q, id } = seedOne();
  q = cancelItem(q, id);
  q = addBase(q, { path: '/src/again.mp4' });
  assert.equal(q.items[1].state, STATES.PENDING);
});

test('getItem returns item or null', () => {
  const { q, id } = seedOne();
  assert.equal(getItem(q, id).id, id);
  assert.equal(getItem(q, 'missing'), null);
});

test('moveItem reorders items and is immutable', () => {
  let q = addBase(createQueue(), { name: 'a.mp4', path: '/a.mp4' });
  q = addBase(q, { name: 'b.mp4', path: '/b.mp4' });
  q = addBase(q, { name: 'c.mp4', path: '/c.mp4' });
  const before = q;
  const moved = moveItem(q, 'item-3', 0);
  assert.deepEqual(moved.items.map((i) => i.id), ['item-3', 'item-1', 'item-2']);
  assert.deepEqual(before.items.map((i) => i.id), ['item-1', 'item-2', 'item-3']);
});

test('moveItem to same index returns same queue object', () => {
  let q = addBase(createQueue(), { name: 'a.mp4', path: '/a.mp4' });
  q = addBase(q, { name: 'b.mp4', path: '/b.mp4' });
  assert.strictEqual(moveItem(q, 'item-1', 0), q);
});

test('moveItem rejects invalid index and unknown item', () => {
  let q = addBase(createQueue(), { name: 'a.mp4', path: '/a.mp4' });
  q = addBase(q, { name: 'b.mp4', path: '/b.mp4' });
  assert.throws(() => moveItem(q, 'item-1', 2), errCode('INVALID_INDEX'));
  assert.throws(() => moveItem(q, 'item-1', -1), errCode('INVALID_INDEX'));
  assert.throws(() => moveItem(q, 'item-1', 0.5), errCode('INVALID_INDEX'));
  assert.throws(() => moveItem(q, 'nope', 0), errCode('ITEM_NOT_FOUND'));
});

test('startItem transitions pending to running; running is idempotent', () => {
  const { q, id } = seedOne();
  const started = startItem(q, id);
  assert.equal(started.items[0].state, STATES.RUNNING);
  assert.notStrictEqual(started, q);
  assert.strictEqual(startItem(started, id), started);
});

test('startItem blocks conflict until resolved', () => {
  const q = addBase(createQueue(), {}, { existingNames: ['clip.mp4'] });
  assert.throws(() => startItem(q, 'item-1'), errCode('CONFLICT_PENDING'));
});

test('pauseItem / resumeItem transitions and idempotence', () => {
  let { q, id } = seedOne();
  const paused = pauseItem(q, id);
  assert.equal(paused.items[0].state, STATES.PAUSED);
  assert.strictEqual(pauseItem(paused, id), paused);
  const resumed = resumeItem(paused, id);
  assert.equal(resumed.items[0].state, STATES.PENDING);
  assert.strictEqual(resumeItem(resumed, id), resumed);
  const running = startItem(resumed, id);
  assert.strictEqual(resumeItem(running, id), running);
  const pausedRunning = pauseItem(running, id);
  assert.equal(pausedRunning.items[0].state, STATES.PAUSED);
});

test('cancelItem cancels active states and rejects terminal items', () => {
  const { q, id } = seedOne();
  const cancelled = cancelItem(q, id);
  assert.equal(cancelled.items[0].state, STATES.CANCELLED);
  assert.throws(() => cancelItem(cancelled, id), errCode('TERMINAL_ITEM'));
  assert.throws(() => startItem(cancelled, id), errCode('TERMINAL_ITEM'));
  assert.throws(() => pauseItem(cancelled, id), errCode('TERMINAL_ITEM'));
});

test('operations reject unknown item references', () => {
  const { q } = seedOne();
  assert.throws(() => startItem(q, 'ghost'), errCode('ITEM_NOT_FOUND'));
  assert.throws(() => pauseItem(q, 'ghost'), errCode('ITEM_NOT_FOUND'));
  assert.throws(() => resumeItem(q, 'ghost'), errCode('ITEM_NOT_FOUND'));
  assert.throws(() => cancelItem(q, 'ghost'), errCode('ITEM_NOT_FOUND'));
  assert.throws(() => updateProgress(q, 'ghost', 0.5), errCode('ITEM_NOT_FOUND'));
  assert.throws(() => failItem(q, 'ghost'), errCode('ITEM_NOT_FOUND'));
  assert.throws(() => retryItem(q, 'ghost'), errCode('ITEM_NOT_FOUND'));
});

test('updateProgress advances running item and is monotonic', () => {
  let { q, id } = seedOne();
  q = startItem(q, id);
  const half = updateProgress(q, id, 0.5);
  assert.equal(half.items[0].progress, 0.5);
  assert.strictEqual(updateProgress(half, id, 0.2), half);
  assert.strictEqual(updateProgress(half, id, 0.5), half);
  const more = updateProgress(half, id, 0.75);
  assert.equal(more.items[0].progress, 0.75);
});

test('updateProgress clamps out-of-range values', () => {
  let { q, id } = seedOne();
  q = startItem(q, id);
  assert.strictEqual(updateProgress(q, id, -1), q);
  const done = updateProgress(q, id, 42);
  assert.equal(done.items[0].progress, 1);
  assert.equal(done.items[0].state, STATES.COMPLETED);
});

test('updateProgress reaching 1 completes item and locks it', () => {
  let { q, id } = seedOne();
  q = startItem(q, id);
  q = updateProgress(q, id, 1);
  assert.equal(q.items[0].state, STATES.COMPLETED);
  assert.throws(() => updateProgress(q, id, 0.5), errCode('TERMINAL_ITEM'));
});

test('updateProgress rejects invalid numbers and wrong states', () => {
  let { q, id } = seedOne();
  assert.throws(() => updateProgress(q, id, 0.5), errCode('INVALID_TRANSITION'));
  q = startItem(q, id);
  assert.throws(() => updateProgress(q, id, Number.NaN), errCode('INVALID_PROGRESS'));
  assert.throws(() => updateProgress(q, id, Infinity), errCode('INVALID_PROGRESS'));
  assert.throws(() => updateProgress(q, id, '0.5'), errCode('INVALID_PROGRESS'));
  const paused = pauseItem(q, id);
  assert.throws(() => updateProgress(paused, id, 0.5), errCode('INVALID_TRANSITION'));
});

test('updateProgress rejects conflict-pending item', () => {
  const q = addBase(createQueue(), {}, { existingNames: ['clip.mp4'] });
  assert.throws(() => updateProgress(q, 'item-1', 0.5), errCode('CONFLICT_PENDING'));
});

test('failItem records failure and retryItem resets to pending', () => {
  let { q, id } = seedOne();
  q = startItem(q, id);
  q = updateProgress(q, id, 0.3);
  q = failItem(q, id, 'disk full');
  assert.equal(q.items[0].state, STATES.FAILED);
  assert.equal(q.items[0].attempts, 1);
  assert.equal(q.items[0].error, 'disk full');
  q = retryItem(q, id);
  assert.equal(q.items[0].state, STATES.PENDING);
  assert.equal(q.items[0].progress, 0);
  assert.equal(q.items[0].error, null);
  assert.equal(q.items[0].attempts, 1);
});

test('retryItem enforces maxAttempts', () => {
  let { q, id } = seedOne({ maxAttempts: 2 });
  q = startItem(q, id);
  q = failItem(q, id);
  q = retryItem(q, id);
  q = startItem(q, id);
  q = failItem(q, id);
  assert.equal(q.items[0].attempts, 2);
  assert.throws(() => retryItem(q, id), errCode('RETRY_LIMIT'));
});

test('retryItem rejects non-failed states and terminal non-failed states', () => {
  let { q, id } = seedOne();
  assert.throws(() => retryItem(q, id), errCode('INVALID_TRANSITION'));
  const cancelled = cancelItem(q, id);
  assert.throws(() => retryItem(cancelled, id), errCode('TERMINAL_ITEM'));
});

test('failItem rejects non-running item', () => {
  const { q, id } = seedOne();
  assert.throws(() => failItem(q, id), errCode('INVALID_TRANSITION'));
});

test('markConflict moves pending/paused item to conflict', () => {
  let { q, id } = seedOne();
  const marked = markConflict(q, id, 'clip.mp4');
  assert.equal(marked.items[0].state, STATES.CONFLICT);
  assert.equal(marked.items[0].conflictName, 'clip.mp4');
  assert.strictEqual(markConflict(marked, id), marked);
  const paused = pauseItem(q, id);
  assert.equal(markConflict(paused, id).items[0].state, STATES.CONFLICT);
});

test('markConflict rejects running item', () => {
  let { q, id } = seedOne();
  q = startItem(q, id);
  assert.throws(() => markConflict(q, id), errCode('INVALID_TRANSITION'));
});

test('resolveConflict overwrite resumes pending with original name', () => {
  let q = addBase(createQueue(), {}, { existingNames: ['clip.mp4'] });
  q = resolveConflict(q, 'item-1', DECISIONS.OVERWRITE);
  const item = q.items[0];
  assert.equal(item.state, STATES.PENDING);
  assert.equal(item.decision, DECISIONS.OVERWRITE);
  assert.equal(item.resolvedName, 'clip.mp4');
  assert.equal(startItem(q, 'item-1').items[0].state, STATES.RUNNING);
});

test('resolveConflict skip cancels item', () => {
  let q = addBase(createQueue(), {}, { existingNames: ['clip.mp4'] });
  q = resolveConflict(q, 'item-1', DECISIONS.SKIP);
  assert.equal(q.items[0].state, STATES.CANCELLED);
  assert.equal(q.items[0].decision, DECISIONS.SKIP);
  assert.equal(q.items[0].resolvedName, null);
});

test('resolveConflict rename picks unique resolved name', () => {
  let q = addBase(createQueue(), {}, { existingNames: ['clip.mp4'] });
  q = resolveConflict(q, 'item-1', DECISIONS.RENAME);
  assert.equal(q.items[0].state, STATES.PENDING);
  assert.equal(q.items[0].decision, DECISIONS.RENAME);
  assert.equal(q.items[0].resolvedName, 'clip (1).mp4');
  assert.equal(q.items[0].name, 'clip.mp4');
});

test('rename handles extension-less names and avoids existing suffixes', () => {
  let q = addBase(createQueue(), { name: 'readme', path: '/readme' }, { existingNames: ['readme'] });
  q = resolveConflict(q, 'item-1', DECISIONS.RENAME);
  assert.equal(q.items[0].resolvedName, 'readme (1)');
  q = addBase(q, { name: 'readme', path: '/readme2' }, { existingNames: ['readme'] });
  q = resolveConflict(q, 'item-2', DECISIONS.RENAME);
  assert.equal(q.items[1].resolvedName, 'readme (2)');
});

test('resolveConflict rejects invalid decision, unknown id, non-conflict item', () => {
  const { q, id } = seedOne();
  assert.throws(() => resolveConflict(q, id, 'merge'), errCode('INVALID_DECISION'));
  assert.throws(() => resolveConflict(q, 'ghost', DECISIONS.OVERWRITE), errCode('ITEM_NOT_FOUND'));
  assert.throws(() => resolveConflict(q, id, DECISIONS.OVERWRITE), errCode('INVALID_TRANSITION'));
});

test('resolveAllConflicts applies one decision to all conflicts with unique names', () => {
  let q = createQueue();
  q = addBase(q, {}, { existingNames: ['clip.mp4'] });
  q = addBase(q, { path: '/src/clip-b.mp4' }, { existingNames: ['clip.mp4'] });
  q = addBase(q, { name: 'other.mp4', path: '/src/other.mp4' });
  assert.equal(getSummary(q).counts.conflict, 2);
  const resolved = resolveAllConflicts(q, DECISIONS.RENAME);
  assert.equal(getSummary(resolved).counts.conflict, 0);
  assert.equal(resolved.items[0].resolvedName, 'clip (1).mp4');
  assert.equal(resolved.items[1].resolvedName, 'clip (2).mp4');
  assert.equal(resolved.items[2].state, STATES.PENDING);
});

test('resolveAllConflicts returns same object when no conflicts', () => {
  const { q } = seedOne();
  assert.strictEqual(resolveAllConflicts(q, DECISIONS.OVERWRITE), q);
  assert.throws(() => resolveAllConflicts(q, 'bogus'), errCode('INVALID_DECISION'));
});

test('summary computes progress and remaining counts', () => {
  let q = createQueue();
  q = addBase(q, { name: 'a.mp4', path: '/a.mp4' });
  q = addBase(q, { name: 'b.mp4', path: '/b.mp4' });
  q = addBase(q, { name: 'c.mp4', path: '/c.mp4' });
  q = startItem(q, 'item-1');
  q = updateProgress(q, 'item-1', 0.5);
  q = startItem(q, 'item-2');
  q = updateProgress(q, 'item-2', 1);
  q = cancelItem(q, 'item-3');
  const s = getSummary(q);
  assert.equal(s.total, 3);
  assert.equal(s.remaining, 1);
  assert.equal(s.counts.completed, 1);
  assert.equal(s.counts.running, 1);
  assert.equal(s.counts.cancelled, 1);
  assert.ok(Math.abs(s.progress - 0.5) < 1e-9);
});

test('summary counts failed items as remaining and excludes cancelled from remaining', () => {
  let q = createQueue();
  q = addBase(q, { name: 'a.mp4', path: '/a.mp4' });
  q = addBase(q, { name: 'b.mp4', path: '/b.mp4' });
  q = startItem(q, 'item-1');
  q = failItem(q, 'item-1');
  q = cancelItem(q, 'item-2');
  const s = getSummary(q);
  assert.equal(s.remaining, 1);
  assert.equal(s.counts.failed, 1);
  assert.equal(s.counts.cancelled, 1);
});

test('serialize/deserialize round-trips mixed queue state', () => {
  let q = createQueue();
  q = addBase(q, { name: 'a.mp4', path: '/a.mp4' });
  q = addBase(q, { name: 'b.mp4', path: '/b.mp4' }, { existingNames: ['b.mp4'] });
  q = addBase(q, { name: 'c.mp4', path: '/c.mp4' });
  q = startItem(q, 'item-1');
  q = updateProgress(q, 'item-1', 0.4);
  q = startItem(q, 'item-3');
  q = failItem(q, 'item-3', 'io error');
  q = resolveConflict(q, 'item-2', DECISIONS.RENAME);
  const json = serializeQueue(q);
  assert.equal(typeof json, 'string');
  const restored = deserializeQueue(json);
  assert.deepEqual(restored, q);
  assert.deepEqual(queueFromObject(queueToObject(q)), q);
});

test('deserialized queue is independent from input object', () => {
  const { q } = seedOne();
  const obj = queueToObject(q);
  const restored = queueFromObject(obj);
  obj.items[0].state = STATES.RUNNING;
  assert.equal(restored.items[0].state, STATES.PENDING);
});

test('deserializeQueue rejects unknown state values', () => {
  const { q } = seedOne();
  const obj = queueToObject(q);
  obj.items[0].state = 'mystery';
  assert.throws(() => queueFromObject(obj), errCode('INVALID_STATE'));
  assert.throws(
    () => deserializeQueue(JSON.stringify(obj)),
    errCode('INVALID_STATE'),
  );
});

test('deserializeQueue rejects malformed payloads', () => {
  assert.throws(() => deserializeQueue('{not json'), errCode('INVALID_SERIALIZATION'));
  assert.throws(() => queueFromObject(null), errCode('INVALID_SERIALIZATION'));
  assert.throws(
    () => queueFromObject({ version: 2, nextId: 1, items: [] }),
    errCode('INVALID_SERIALIZATION'),
  );
  assert.throws(
    () => queueFromObject({ version: 1, nextId: 1, items: {} }),
    errCode('INVALID_SERIALIZATION'),
  );
  assert.throws(
    () => queueFromObject({ version: 1, nextId: 0, items: [] }),
    errCode('INVALID_SERIALIZATION'),
  );
  const { q } = seedOne();
  const badProgress = queueToObject(q);
  badProgress.items[0].progress = 1.5;
  assert.throws(() => queueFromObject(badProgress), errCode('INVALID_SERIALIZATION'));
  const badDecision = queueToObject(q);
  badDecision.items[0].decision = 'merge';
  assert.throws(() => queueFromObject(badDecision), errCode('INVALID_SERIALIZATION'));
  const badDup = queueToObject(q);
  badDup.items.push({ ...badDup.items[0], id: 'item-x' });
  assert.throws(() => queueFromObject(badDup), errCode('INVALID_SERIALIZATION'));
});

test('state constants are complete and frozen', () => {
  assert.equal(STATE_VALUES.length, 7);
  assert.ok(Object.isFrozen(STATES));
  assert.deepEqual(new Set(STATE_VALUES), new Set(Object.values(STATES)));
});

test('applyQueueAction drives a full recipe flow', () => {
  let q = createQueue();
  q = applyQueueAction(q, {
    type: 'add',
    payload: { item: { name: 'a.mp4', path: '/a.mp4', size: 10, kind: 'video' } },
  });
  q = applyQueueAction(q, {
    type: 'add',
    payload: {
      item: { name: 'b.mp4', path: '/b.mp4', size: 20, kind: 'video' },
      existingNames: ['b.mp4'],
    },
  });
  q = applyQueueAction(q, { type: 'resolveAllConflicts', payload: { decision: 'rename' } });
  q = applyQueueAction(q, { type: 'start', payload: { id: 'item-1' } });
  q = applyQueueAction(q, { type: 'progress', payload: { id: 'item-1', progress: 0.5 } });
  q = applyQueueAction(q, { type: 'pause', payload: { id: 'item-1' } });
  q = applyQueueAction(q, { type: 'resume', payload: { id: 'item-1' } });
  q = applyQueueAction(q, { type: 'start', payload: { id: 'item-1' } });
  q = applyQueueAction(q, { type: 'fail', payload: { id: 'item-1', error: 'boom' } });
  q = applyQueueAction(q, { type: 'retry', payload: { id: 'item-1' } });
  q = applyQueueAction(q, { type: 'start', payload: { id: 'item-1' } });
  q = applyQueueAction(q, { type: 'progress', payload: { id: 'item-1', value: 1 } });
  q = applyQueueAction(q, { type: 'cancel', payload: { id: 'item-2' } });
  assert.equal(q.items[0].state, STATES.COMPLETED);
  assert.equal(q.items[1].state, STATES.CANCELLED);
  assert.equal(q.items[1].resolvedName, 'b (1).mp4');
  assert.equal(getSummary(q).progress, 0.5);
});

test('applyQueueAction supports flat action objects and rejects unknown actions', () => {
  let q = createQueue();
  q = applyQueueAction(q, { type: 'add', name: 'flat.mp4', path: '/flat.mp4', size: 1, kind: 'video' });
  assert.equal(q.items.length, 1);
  q = applyQueueAction(q, { type: 'start', id: 'item-1' });
  assert.equal(q.items[0].state, STATES.RUNNING);
  assert.throws(() => applyQueueAction(q, { type: 'nope' }), errCode('INVALID_ACTION'));
  assert.throws(() => applyQueueAction(q, null), errCode('INVALID_ACTION'));
});
