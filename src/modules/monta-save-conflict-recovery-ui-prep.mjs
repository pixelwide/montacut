// Pure, DOM-free save-conflict detection and recovery planning.
// Hashing, timestamps, file IO and UI live behind caller-provided boundaries.

export const CHOICES = Object.freeze(['keep-mine', 'use-disk', 'save-copy']);

function fail(message) {
  throw new TypeError(message);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertObject(value, label) {
  if (!isPlainObject(value)) fail(`${label} must be an object`);
  return value;
}

function assertHash(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    fail(`${label}.hash must be a non-empty string`);
  }
  return value;
}

function assertTimestamp(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    fail(`${label}.modifiedAt must be a non-negative finite number`);
  }
  return value;
}

export function createSnapshot(input) {
  assertObject(input, 'snapshot');
  return Object.freeze({
    hash: assertHash(input.hash, 'snapshot'),
    modifiedAt: assertTimestamp(input.modifiedAt, 'snapshot'),
  });
}

export function createLocalState(input) {
  assertObject(input, 'local');
  return Object.freeze({ hash: assertHash(input.hash, 'local') });
}

function assertSnapshot(value, label) {
  assertObject(value, label);
  assertHash(value.hash, label);
  assertTimestamp(value.modifiedAt, label);
  return value;
}

function assertLocal(value, label) {
  assertObject(value, label);
  assertHash(value.hash, label);
  return value;
}

export function detectConflict(input) {
  assertObject(input, 'input');
  const base = assertSnapshot(input.base, 'base');
  const disk = assertSnapshot(input.disk, 'disk');
  const local = assertLocal(input.local, 'local');

  const diskChanged = disk.hash !== base.hash || disk.modifiedAt !== base.modifiedAt;
  const localChanged = local.hash !== base.hash;

  let status = 'none';
  let reason;
  if (!diskChanged) {
    reason = localChanged ? 'disk-unchanged' : 'no-change';
  } else if (disk.hash === local.hash) {
    reason = 'same-content';
  } else if (!localChanged) {
    reason = 'disk-only-change';
  } else {
    status = 'conflict';
    reason = 'diverged';
  }

  return Object.freeze({ status, reason, diskChanged, localChanged });
}

export function planRecovery(input) {
  assertObject(input, 'input');
  const detection = assertObject(input.detection, 'detection');
  if (detection.status !== 'none' && detection.status !== 'conflict') {
    fail('detection.status must be "none" or "conflict"');
  }
  const { choice } = input;
  if (!CHOICES.includes(choice)) {
    fail(`choice must be one of: ${CHOICES.join(', ')}`);
  }

  const conflict = detection.status === 'conflict';
  if (choice === 'keep-mine') {
    return Object.freeze({
      action: 'write-file',
      source: 'local',
      target: 'project-file',
      overwrite: true,
      conflict,
    });
  }
  if (choice === 'use-disk') {
    return Object.freeze({
      action: 'load-file',
      source: 'disk',
      replaceBuffer: true,
      conflict,
    });
  }

  const { copyPath } = input;
  if (typeof copyPath !== 'string' || copyPath.trim() === '') {
    fail('copyPath is required for save-copy');
  }
  return Object.freeze({
    action: 'write-file',
    source: 'local',
    target: 'copy',
    copyPath,
    overwrite: false,
    conflict,
  });
}

export function serializeState(input) {
  assertObject(input, 'state');
  return JSON.stringify({
    version: 1,
    base: createSnapshot(input.base),
    disk: createSnapshot(input.disk),
    local: createLocalState(input.local),
  });
}

export function deserializeState(json) {
  if (typeof json !== 'string') fail('state must be a JSON string');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    fail('state is not valid JSON');
  }
  assertObject(parsed, 'state');
  if (parsed.version !== 1) fail('unsupported state version');
  return Object.freeze({
    base: createSnapshot(parsed.base),
    disk: createSnapshot(parsed.disk),
    local: createLocalState(parsed.local),
  });
}

export const OPERATIONS = Object.freeze({
  'detect-conflict': (payload) => detectConflict(payload),
  'plan-recovery': (payload) => planRecovery(payload),
  'serialize-state': (payload) => serializeState(payload),
  'deserialize-state': (payload) => {
    assertObject(payload, 'payload');
    return deserializeState(payload.json);
  },
});

export function runOperation(name, payload) {
  if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(OPERATIONS, name)) {
    fail(`unknown operation: ${String(name)}`);
  }
  return OPERATIONS[name](payload);
}
