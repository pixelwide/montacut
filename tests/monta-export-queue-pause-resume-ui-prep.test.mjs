import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STATES,
  createQueue,
  createCommand,
  serializeCommand,
  deserializeCommand,
  applyCommand,
  applyCommands,
} from '../src/modules/monta-export-queue-pause-resume-ui-prep.mjs';

const base = () => createQueue([
  { id: 'run', status: STATES.RUNNING, name: 'a.mp4' },
  { id: 'w1', name: 'b.mp4' },
  { id: 'w2', name: 'c.mp4' },
  { id: 'p1', status: STATES.PAUSED, name: 'd.mp4' },
  { id: 'w3', name: 'e.mp4' },
]);

test('createQueue validates input, status, and duplicate ids', () => {
  assert.equal(createQueue([{ id: 'a' }])[0].status, STATES.WAITING);
  assert.throws(() => createQueue('nope'), /array/);
  assert.throws(() => createQueue([null]), /object/);
  assert.throws(() => createQueue([{ id: '' }]), /id/);
  assert.throws(() => createQueue([{ id: 'a' }, { id: 'a' }]), /duplicate/);
  assert.throws(() => createQueue([{ id: 'a', status: 'done' }]), /invalid status/);
});

test('pause and resume follow valid state transitions', () => {
  const paused = applyCommand(base(), { type: 'pause', id: 'run' });
  assert.equal(paused[0].status, STATES.PAUSED);
  const resumed = applyCommand(paused, { type: 'resume', id: 'run' });
  assert.equal(resumed[0].status, STATES.RUNNING);

  assert.throws(() => applyCommand(base(), { type: 'pause', id: 'w1' }), /cannot pause/);
  assert.throws(() => applyCommand(base(), { type: 'pause', id: 'p1' }), /cannot pause/);
  assert.throws(() => applyCommand(base(), { type: 'resume', id: 'run' }), /cannot resume/);
  assert.throws(() => applyCommand(base(), { type: 'resume', id: 'w1' }), /cannot resume/);
  assert.throws(() => applyCommand(base(), { type: 'pause', id: 'missing' }), /unknown/);
});

test('only waiting items move, boundaries are no-ops, running/paused are stable', () => {
  const moved = applyCommand(base(), { type: 'move', id: 'w1', direction: 'down' });
  assert.deepEqual(moved.map((i) => i.id), ['run', 'w2', 'w1', 'p1', 'w3']);

  const back = applyCommand(moved, { type: 'move', id: 'w1', direction: 'up' });
  assert.deepEqual(back.map((i) => i.id), ['run', 'w1', 'w2', 'p1', 'w3']);

  // w1 at index 1 cannot cross running item; w3 at index 4 cannot cross paused item.
  assert.deepEqual(applyCommand(base(), { type: 'move', id: 'w1', direction: 'up' }).map((i) => i.id), base().map((i) => i.id));
  assert.deepEqual(applyCommand(base(), { type: 'move', id: 'w3', direction: 'up' }).map((i) => i.id), base().map((i) => i.id));
  assert.deepEqual(applyCommand(base(), { type: 'move', id: 'w3', direction: 'down' }).map((i) => i.id), base().map((i) => i.id));
  // Absolute boundaries.
  const two = createQueue([{ id: 'a' }, { id: 'b' }]);
  assert.deepEqual(applyCommand(two, { type: 'move', id: 'a', direction: 'up' }).map((i) => i.id), ['a', 'b']);
  assert.deepEqual(applyCommand(two, { type: 'move', id: 'b', direction: 'down' }).map((i) => i.id), ['a', 'b']);

  assert.throws(() => applyCommand(base(), { type: 'move', id: 'run', direction: 'down' }), /waiting/);
  assert.throws(() => applyCommand(base(), { type: 'move', id: 'p1', direction: 'up' }), /waiting/);
});

test('remove drops non-running items and rejects running or unknown ids', () => {
  assert.deepEqual(applyCommand(base(), { type: 'remove', id: 'w1' }).map((i) => i.id), ['run', 'w2', 'p1', 'w3']);
  assert.deepEqual(applyCommand(base(), { type: 'remove', id: 'p1' }).map((i) => i.id), ['run', 'w1', 'w2', 'w3']);
  assert.throws(() => applyCommand(base(), { type: 'remove', id: 'run' }), /running/);
  assert.throws(() => applyCommand(base(), { type: 'remove', id: 'missing' }), /unknown/);
});

test('operations are immutable', () => {
  const original = base();
  const snapshot = original.map((i) => ({ ...i }));
  applyCommand(original, { type: 'pause', id: 'run' });
  applyCommand(original, { type: 'move', id: 'w1', direction: 'down' });
  applyCommand(original, { type: 'remove', id: 'w1' });
  assert.deepEqual(original, snapshot);
});

test('commands are validated and JSON-serializable for AI/recipe use', () => {
  assert.deepEqual(createCommand('pause', 'run'), { type: 'pause', id: 'run' });
  assert.deepEqual(createCommand('move', 'w1', { direction: 'down' }), { type: 'move', id: 'w1', direction: 'down' });

  const json = serializeCommand(createCommand('resume', 'run'));
  assert.equal(json, '{"type":"resume","id":"run"}');
  assert.deepEqual(deserializeCommand(json), { type: 'resume', id: 'run' });

  assert.throws(() => createCommand('jump', 'run'), /type/);
  assert.throws(() => createCommand('move', 'w1', { direction: 'left' }), /direction/);
  assert.throws(() => createCommand('pause', 'w1', { direction: 'up' }), /direction/);
  assert.throws(() => createCommand('pause', ' '), /id/);
  assert.throws(() => deserializeCommand('{bad'), /JSON/);
  assert.throws(() => deserializeCommand('{"type":"move","id":"w1"}'), /direction/);
});

test('applyCommands replays a serialized recipe in order', () => {
  const recipe = [
    { type: 'pause', id: 'run' },
    { type: 'move', id: 'w2', direction: 'up' },
    { type: 'remove', id: 'w3' },
  ].map((command) => serializeCommand(command));

  let queue = base();
  for (const line of recipe) queue = applyCommand(queue, deserializeCommand(line));
  assert.deepEqual(queue.map((i) => [i.id, i.status]), [
    ['run', STATES.PAUSED],
    ['w2', STATES.WAITING],
    ['w1', STATES.WAITING],
    ['p1', STATES.PAUSED],
  ]);

  const replayed = applyCommands(base(), recipe.map(deserializeCommand));
  assert.deepEqual(replayed, queue);
  assert.throws(() => applyCommands(base(), 'nope'), /array/);
});
