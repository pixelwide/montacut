// Pure media import queue + conflict resolution model.
// No DOM / filesystem / timers: safe for UI, AI recipes, and server APIs.

export const STATES = Object.freeze({
  PENDING: 'pending',
  RUNNING: 'running',
  PAUSED: 'paused',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  CONFLICT: 'conflict',
});

export const STATE_VALUES = Object.freeze(Object.values(STATES));
export const DECISIONS = Object.freeze({
  OVERWRITE: 'overwrite',
  SKIP: 'skip',
  RENAME: 'rename',
});
export const DECISION_VALUES = Object.freeze(Object.values(DECISIONS));
export const TERMINAL_STATES = Object.freeze([
  STATES.COMPLETED,
  STATES.FAILED,
  STATES.CANCELLED,
]);

const TERMINAL_SET = new Set(TERMINAL_STATES);
const STATE_SET = new Set(STATE_VALUES);
const DECISION_SET = new Set(DECISION_VALUES);
const QUEUE_VERSION = 1;
const DEFAULT_MAX_ATTEMPTS = 3;

export class QueueError extends Error {
  constructor(code, message, detail = {}) {
    super(message);
    this.name = 'QueueError';
    this.code = code;
    Object.assign(this, detail);
  }
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

export function createQueue() {
  return { version: QUEUE_VERSION, nextId: 1, items: [] };
}

function findIndex(queue, id) {
  const index = queue.items.findIndex((item) => item.id === id);
  if (index === -1) {
    throw new QueueError('ITEM_NOT_FOUND', `queue item not found: ${String(id)}`, { itemId: id });
  }
  return index;
}

function requireMutable(queue, id) {
  const index = findIndex(queue, id);
  const item = queue.items[index];
  if (TERMINAL_SET.has(item.state)) {
    throw new QueueError('TERMINAL_ITEM', `item is in terminal state: ${item.state}`, {
      itemId: id,
      state: item.state,
    });
  }
  return { index, item };
}

function withItem(queue, index, item) {
  const items = queue.items.slice();
  items[index] = item;
  return { ...queue, items };
}

function effectiveName(item) {
  return item.resolvedName ?? item.name;
}

function splitName(name) {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return [name, ''];
  return [name.slice(0, dot), name.slice(dot)];
}

function uniqueName(name, taken) {
  if (!taken.has(name)) return name;
  const [base, ext] = splitName(name);
  for (let n = 1; ; n += 1) {
    const candidate = `${base} (${n})${ext}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export function getItem(queue, id) {
  return queue.items.find((item) => item.id === id) ?? null;
}

export function addItem(queue, input, options = {}) {
  if (!isObject(input)) {
    throw new QueueError('INVALID_INPUT', 'item input must be an object');
  }
  const name = input.name;
  const path = input.path ?? input.name;
  const size = input.size ?? 0;
  const kind = input.kind ?? 'other';
  const maxAttempts = input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;

  if (!isNonEmptyString(name)) {
    throw new QueueError('INVALID_INPUT', 'item name must be a non-empty string');
  }
  if (!isNonEmptyString(path)) {
    throw new QueueError('INVALID_INPUT', 'item path must be a non-empty string');
  }
  if (!isFiniteNumber(size) || size < 0) {
    throw new QueueError('INVALID_INPUT', 'item size must be a finite number >= 0');
  }
  if (!isNonEmptyString(kind)) {
    throw new QueueError('INVALID_INPUT', 'item kind must be a non-empty string');
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new QueueError('INVALID_INPUT', 'maxAttempts must be an integer >= 1');
  }
  if (queue.items.some((item) => item.path === path)) {
    throw new QueueError('DUPLICATE_PATH', `duplicate path: ${path}`, { path });
  }

  let id = input.id;
  let nextId = queue.nextId;
  if (id === undefined) {
    id = `item-${nextId}`;
    nextId += 1;
  } else {
    if (!isNonEmptyString(id)) {
      throw new QueueError('INVALID_INPUT', 'item id must be a non-empty string');
    }
    if (queue.items.some((item) => item.id === id)) {
      throw new QueueError('DUPLICATE_ID', `duplicate id: ${id}`, { itemId: id });
    }
  }

  const existingNames = new Set(options.existingNames ?? []);
  for (const item of queue.items) {
    if (item.state !== STATES.CANCELLED) existingNames.add(effectiveName(item));
  }
  const collides = existingNames.has(name);

  const item = {
    id,
    name,
    path,
    size,
    kind,
    state: collides ? STATES.CONFLICT : STATES.PENDING,
    progress: 0,
    attempts: 0,
    maxAttempts,
    decision: null,
    resolvedName: null,
    conflictName: collides ? name : null,
    error: null,
  };
  return { ...queue, nextId, items: [...queue.items, item] };
}

export function moveItem(queue, id, toIndex) {
  const index = findIndex(queue, id);
  if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex >= queue.items.length) {
    throw new QueueError('INVALID_INDEX', `invalid target index: ${String(toIndex)}`, { toIndex });
  }
  if (index === toIndex) return queue;
  const items = queue.items.slice();
  const [item] = items.splice(index, 1);
  items.splice(toIndex, 0, item);
  return { ...queue, items };
}

export function startItem(queue, id) {
  const { index, item } = requireMutable(queue, id);
  if (item.state === STATES.CONFLICT) {
    throw new QueueError('CONFLICT_PENDING', 'resolve conflict before starting item', { itemId: id });
  }
  if (item.state === STATES.RUNNING) return queue;
  if (item.state !== STATES.PENDING) {
    throw new QueueError('INVALID_TRANSITION', `cannot start item from state: ${item.state}`, {
      itemId: id,
      state: item.state,
    });
  }
  return withItem(queue, index, { ...item, state: STATES.RUNNING, error: null });
}

export function updateProgress(queue, id, value) {
  if (!isFiniteNumber(value)) {
    throw new QueueError('INVALID_PROGRESS', 'progress must be a finite number');
  }
  const { index, item } = requireMutable(queue, id);
  if (item.state === STATES.CONFLICT) {
    throw new QueueError('CONFLICT_PENDING', 'resolve conflict before progress update', { itemId: id });
  }
  if (item.state !== STATES.RUNNING) {
    throw new QueueError('INVALID_TRANSITION', `cannot update progress from state: ${item.state}`, {
      itemId: id,
      state: item.state,
    });
  }
  const next = clamp01(value);
  if (next <= item.progress) return queue; // monotonic guarantee
  if (next >= 1) {
    return withItem(queue, index, { ...item, progress: 1, state: STATES.COMPLETED });
  }
  return withItem(queue, index, { ...item, progress: next });
}

export function pauseItem(queue, id) {
  const { index, item } = requireMutable(queue, id);
  if (item.state === STATES.PAUSED) return queue;
  if (item.state !== STATES.PENDING && item.state !== STATES.RUNNING) {
    throw new QueueError('INVALID_TRANSITION', `cannot pause item from state: ${item.state}`, {
      itemId: id,
      state: item.state,
    });
  }
  return withItem(queue, index, { ...item, state: STATES.PAUSED });
}

export function resumeItem(queue, id) {
  const { index, item } = requireMutable(queue, id);
  if (item.state === STATES.PENDING || item.state === STATES.RUNNING) return queue;
  if (item.state !== STATES.PAUSED) {
    throw new QueueError('INVALID_TRANSITION', `cannot resume item from state: ${item.state}`, {
      itemId: id,
      state: item.state,
    });
  }
  return withItem(queue, index, { ...item, state: STATES.PENDING });
}

export function cancelItem(queue, id) {
  const { index, item } = requireMutable(queue, id);
  return withItem(queue, index, { ...item, state: STATES.CANCELLED });
}

export function failItem(queue, id, error = 'import failed') {
  const { index, item } = requireMutable(queue, id);
  if (item.state !== STATES.RUNNING) {
    throw new QueueError('INVALID_TRANSITION', `cannot fail item from state: ${item.state}`, {
      itemId: id,
      state: item.state,
    });
  }
  return withItem(queue, index, {
    ...item,
    state: STATES.FAILED,
    attempts: item.attempts + 1,
    error: typeof error === 'string' ? error : String(error),
  });
}

export function retryItem(queue, id) {
  const index = findIndex(queue, id);
  const item = queue.items[index];
  if (item.state !== STATES.FAILED) {
    if (TERMINAL_SET.has(item.state)) {
      throw new QueueError('TERMINAL_ITEM', `item is in terminal state: ${item.state}`, {
        itemId: id,
        state: item.state,
      });
    }
    throw new QueueError('INVALID_TRANSITION', `cannot retry item from state: ${item.state}`, {
      itemId: id,
      state: item.state,
    });
  }
  if (item.attempts >= item.maxAttempts) {
    throw new QueueError('RETRY_LIMIT', 'retry attempts exhausted', {
      itemId: id,
      attempts: item.attempts,
      maxAttempts: item.maxAttempts,
    });
  }
  return withItem(queue, index, {
    ...item,
    state: STATES.PENDING,
    progress: 0,
    error: null,
  });
}

export function markConflict(queue, id, existingName = null) {
  const { index, item } = requireMutable(queue, id);
  if (item.state === STATES.CONFLICT) return queue;
  if (item.state !== STATES.PENDING && item.state !== STATES.PAUSED) {
    throw new QueueError('INVALID_TRANSITION', `cannot mark conflict from state: ${item.state}`, {
      itemId: id,
      state: item.state,
    });
  }
  const name = existingName ?? effectiveName(item);
  return withItem(queue, index, {
    ...item,
    state: STATES.CONFLICT,
    decision: null,
    resolvedName: null,
    conflictName: name,
  });
}

export function resolveConflict(queue, id, decision) {
  if (!DECISION_SET.has(decision)) {
    throw new QueueError('INVALID_DECISION', `unknown conflict decision: ${String(decision)}`, {
      decision,
    });
  }
  const { index, item } = requireMutable(queue, id);
  if (item.state !== STATES.CONFLICT) {
    throw new QueueError('INVALID_TRANSITION', `item has no pending conflict: ${item.state}`, {
      itemId: id,
      state: item.state,
    });
  }
  if (decision === DECISIONS.OVERWRITE) {
    return withItem(queue, index, {
      ...item,
      state: STATES.PENDING,
      decision,
      resolvedName: item.name,
    });
  }
  if (decision === DECISIONS.SKIP) {
    return withItem(queue, index, {
      ...item,
      state: STATES.CANCELLED,
      decision,
      resolvedName: null,
    });
  }
  // rename: avoid all other effective names, own name, and conflict source name
  const taken = new Set([item.name, item.conflictName ?? item.name]);
  for (let i = 0; i < queue.items.length; i += 1) {
    if (i !== index) taken.add(effectiveName(queue.items[i]));
  }
  return withItem(queue, index, {
    ...item,
    state: STATES.PENDING,
    decision,
    resolvedName: uniqueName(item.name, taken),
  });
}

export function resolveAllConflicts(queue, decision) {
  if (!DECISION_SET.has(decision)) {
    throw new QueueError('INVALID_DECISION', `unknown conflict decision: ${String(decision)}`, {
      decision,
    });
  }
  const conflictIds = queue.items
    .filter((item) => item.state === STATES.CONFLICT)
    .map((item) => item.id);
  if (conflictIds.length === 0) return queue;
  let next = queue;
  for (const id of conflictIds) next = resolveConflict(next, id, decision);
  return next;
}

export function getSummary(queue) {
  const counts = {
    pending: 0,
    running: 0,
    paused: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    conflict: 0,
  };
  let progressSum = 0;
  for (const item of queue.items) {
    counts[item.state] += 1;
    progressSum += item.progress;
  }
  const total = queue.items.length;
  return {
    total,
    remaining: total - counts.completed - counts.cancelled,
    progress: total === 0 ? 0 : clamp01(progressSum / total),
    counts,
  };
}

export function queueToObject(queue) {
  return JSON.parse(JSON.stringify(queue));
}

export function serializeQueue(queue) {
  return JSON.stringify(queueToObject(queue));
}

function validateItem(raw, index, ids, paths) {
  const at = `items[${index}]`;
  const fail = (message) => {
    throw new QueueError('INVALID_SERIALIZATION', `${at}: ${message}`);
  };
  if (!isObject(raw)) fail('must be an object');
  if (!isNonEmptyString(raw.id)) fail('invalid id');
  if (ids.has(raw.id)) fail(`duplicate id: ${raw.id}`);
  ids.add(raw.id);
  if (!isNonEmptyString(raw.name)) fail('invalid name');
  if (!isNonEmptyString(raw.path)) fail('invalid path');
  if (paths.has(raw.path)) fail(`duplicate path: ${raw.path}`);
  paths.add(raw.path);
  if (!isFiniteNumber(raw.size) || raw.size < 0) fail('invalid size');
  if (!isNonEmptyString(raw.kind)) fail('invalid kind');
  if (!STATE_SET.has(raw.state)) {
    throw new QueueError('INVALID_STATE', `${at}: unknown state: ${String(raw.state)}`, {
      state: raw.state,
    });
  }
  if (!isFiniteNumber(raw.progress) || raw.progress < 0 || raw.progress > 1) {
    fail('progress must be within 0..1');
  }
  if (!Number.isInteger(raw.attempts) || raw.attempts < 0) fail('invalid attempts');
  if (!Number.isInteger(raw.maxAttempts) || raw.maxAttempts < 1) fail('invalid maxAttempts');
  if (raw.decision !== null && !DECISION_SET.has(raw.decision)) fail('invalid decision');
  if (raw.resolvedName !== null && typeof raw.resolvedName !== 'string') fail('invalid resolvedName');
  if (raw.conflictName !== null && typeof raw.conflictName !== 'string') fail('invalid conflictName');
  if (raw.error !== null && typeof raw.error !== 'string') fail('invalid error');
  return {
    id: raw.id,
    name: raw.name,
    path: raw.path,
    size: raw.size,
    kind: raw.kind,
    state: raw.state,
    progress: raw.progress,
    attempts: raw.attempts,
    maxAttempts: raw.maxAttempts,
    decision: raw.decision,
    resolvedName: raw.resolvedName,
    conflictName: raw.conflictName,
    error: raw.error,
  };
}

export function queueFromObject(raw) {
  if (!isObject(raw)) {
    throw new QueueError('INVALID_SERIALIZATION', 'queue must be an object');
  }
  if (raw.version !== QUEUE_VERSION) {
    throw new QueueError('INVALID_SERIALIZATION', `unsupported version: ${String(raw.version)}`);
  }
  if (!Array.isArray(raw.items)) {
    throw new QueueError('INVALID_SERIALIZATION', 'items must be an array');
  }
  if (!Number.isInteger(raw.nextId) || raw.nextId < 1) {
    throw new QueueError('INVALID_SERIALIZATION', 'nextId must be an integer >= 1');
  }
  const ids = new Set();
  const paths = new Set();
  const items = raw.items.map((item, index) => validateItem(item, index, ids, paths));
  return { version: QUEUE_VERSION, nextId: raw.nextId, items };
}

export function deserializeQueue(json) {
  let raw;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new QueueError('INVALID_SERIALIZATION', 'invalid JSON');
  }
  return queueFromObject(raw);
}

export function applyQueueAction(queue, action) {
  if (!isObject(action) || typeof action.type !== 'string') {
    throw new QueueError('INVALID_ACTION', 'action must be an object with a string type');
  }
  const payload = isObject(action.payload) ? action.payload : action;
  switch (action.type) {
    case 'add':
      return addItem(queue, payload.item ?? payload, { existingNames: payload.existingNames });
    case 'move':
      return moveItem(queue, payload.id, payload.toIndex);
    case 'start':
      return startItem(queue, payload.id);
    case 'progress':
      return updateProgress(queue, payload.id, payload.progress ?? payload.value);
    case 'pause':
      return pauseItem(queue, payload.id);
    case 'resume':
      return resumeItem(queue, payload.id);
    case 'fail':
      return failItem(queue, payload.id, payload.error);
    case 'retry':
      return retryItem(queue, payload.id);
    case 'cancel':
      return cancelItem(queue, payload.id);
    case 'markConflict':
      return markConflict(queue, payload.id, payload.existingName);
    case 'resolveConflict':
      return resolveConflict(queue, payload.id, payload.decision);
    case 'resolveAllConflicts':
      return resolveAllConflicts(queue, payload.decision);
    default:
      throw new QueueError('INVALID_ACTION', `unknown action type: ${action.type}`, {
        type: action.type,
      });
  }
}
