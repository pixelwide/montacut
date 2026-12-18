// DOM-independent export queue operations: pause/resume, reorder, remove.
// Commands are plain JSON objects so UI, AI API, and recipes share one path.

export const STATES = Object.freeze({
  WAITING: 'waiting',
  RUNNING: 'running',
  PAUSED: 'paused',
});

const STATE_VALUES = new Set(Object.values(STATES));
const COMMAND_TYPES = new Set(['pause', 'resume', 'move', 'remove']);
const DIRECTIONS = new Set(['up', 'down']);

function fail(message) {
  throw new Error(message);
}

function assertId(id) {
  if (typeof id !== 'string' || id.trim() === '') fail('id must be a non-empty string');
}

export function createQueue(items = []) {
  if (!Array.isArray(items)) fail('items must be an array');
  const seen = new Set();
  return items.map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('item must be an object');
    assertId(raw.id);
    if (seen.has(raw.id)) fail(`duplicate id: ${raw.id}`);
    seen.add(raw.id);
    const status = raw.status === undefined ? STATES.WAITING : raw.status;
    if (!STATE_VALUES.has(status)) fail(`invalid status: ${status}`);
    return Object.freeze({ ...raw, status });
  });
}

function normalizeCommand(command) {
  if (!command || typeof command !== 'object' || Array.isArray(command)) {
    fail('command must be an object');
  }
  if (!COMMAND_TYPES.has(command.type)) fail(`invalid command type: ${command.type}`);
  assertId(command.id);
  if (command.type === 'move') {
    if (!DIRECTIONS.has(command.direction)) fail('move direction must be up or down');
    return { type: command.type, id: command.id, direction: command.direction };
  }
  if (command.direction !== undefined) fail('direction is only allowed for move');
  return { type: command.type, id: command.id };
}

export function createCommand(type, id, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    fail('options must be an object');
  }
  return normalizeCommand({ type, id, direction: options.direction });
}

export function serializeCommand(command) {
  return JSON.stringify(normalizeCommand(command));
}

export function deserializeCommand(json) {
  if (typeof json !== 'string') fail('json must be a string');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    fail('invalid JSON command');
  }
  return normalizeCommand(parsed);
}

export function applyCommand(queue, rawCommand) {
  const current = createQueue(queue);
  const command = normalizeCommand(rawCommand);
  const index = current.findIndex((item) => item.id === command.id);
  if (index === -1) fail(`unknown item id: ${command.id}`);

  if (command.type === 'pause' || command.type === 'resume') {
    const expected = command.type === 'pause' ? STATES.RUNNING : STATES.PAUSED;
    const next = command.type === 'pause' ? STATES.PAUSED : STATES.RUNNING;
    if (current[index].status !== expected) {
      fail(`cannot ${command.type} item in status: ${current[index].status}`);
    }
    const nextQueue = current.slice();
    nextQueue[index] = Object.freeze({ ...current[index], status: next });
    return nextQueue;
  }

  if (command.type === 'move') {
    if (current[index].status !== STATES.WAITING) fail('only waiting items can be moved');
    const target = index + (command.direction === 'up' ? -1 : 1);
    if (target < 0 || target >= current.length) return current;
    // A waiting item never crosses a running/paused item, so their order is stable.
    if (current[target].status !== STATES.WAITING) return current;
    const nextQueue = current.slice();
    [nextQueue[index], nextQueue[target]] = [nextQueue[target], nextQueue[index]];
    return nextQueue;
  }

  if (current[index].status === STATES.RUNNING) fail('running item cannot be removed');
  return current.filter((_, i) => i !== index);
}

export function applyCommands(queue, commands) {
  if (!Array.isArray(commands)) fail('commands must be an array');
  return commands.reduce((next, command) => applyCommand(next, command), createQueue(queue));
}
