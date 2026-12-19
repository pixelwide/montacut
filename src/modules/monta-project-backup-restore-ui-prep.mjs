// MontaCut project backup snapshot / restore planning module.
// Pure and DOM-free: every operation accepts and returns JSON-serializable data,
// so the UI, AI API, and recipes can all drive it through runOperation().

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

/** Platform-dependent command quoting lives ONLY here (replaceable boundary). */
export const PLATFORMS = Object.freeze({
  darwin: Object.freeze({
    id: 'darwin',
    status: 'primary: tested mac baseline',
    quote: (value) => `'${String(value).replace(/'/g, `'\\''`)}'`,
  }),
  linux: Object.freeze({
    id: 'linux',
    status: 'untested: mac-first policy',
    quote: (value) => `'${String(value).replace(/'/g, `'\\''`)}'`,
  }),
  win32: Object.freeze({
    id: 'win32',
    status: 'untested: replaceable quoting stub',
    quote: (value) => `"${String(value).replace(/"/g, '\\"')}"`,
  }),
});
export const DEFAULT_PLATFORM = 'darwin';
export const MAC_ONLY = Object.freeze(['darwin is the only tested platform', 'command strings use PLATFORMS[platform].quote; win32/linux quoting is untested']);
function fail(message) {
  throw new TypeError(`invalid input: ${message}`);
}

function assertSnapshot(raw, index) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(`snapshots[${index}] must be an object`);
  const { id, createdAt, reason, sizeBytes, clipCount, pinned = false } = raw;
  if (typeof id !== 'string' || !id.trim()) fail(`snapshots[${index}].id must be a non-empty string`);
  if (typeof createdAt !== 'string' || !ISO_DATE.test(createdAt) || Number.isNaN(Date.parse(createdAt))) {
    fail(`snapshots[${index}].createdAt must be an ISO-8601 date string with timezone`);
  }
  if (typeof reason !== 'string' || !reason.trim()) fail(`snapshots[${index}].reason must be a non-empty string`);
  if (typeof sizeBytes !== 'number' || !Number.isFinite(sizeBytes) || sizeBytes < 0) {
    fail(`snapshots[${index}].sizeBytes must be a non-negative finite number`);
  }
  if (!Number.isInteger(clipCount) || clipCount < 0) fail(`snapshots[${index}].clipCount must be a non-negative integer`);
  if (typeof pinned !== 'boolean') fail(`snapshots[${index}].pinned must be a boolean`);
  return {
    id: id.trim(),
    createdAt: new Date(Date.parse(createdAt)).toISOString(),
    reason: reason.trim(),
    sizeBytes,
    clipCount,
    pinned,
  };
}

/** Validate, merge snapshots sharing the same instant, and sort newest-first. */
export function normalizeSnapshots(list) {
  if (!Array.isArray(list)) fail('snapshots must be an array');
  const byInstant = new Map();
  list.forEach((raw, index) => {
    const snap = assertSnapshot(raw, index);
    const key = String(Date.parse(snap.createdAt));
    const prev = byInstant.get(key);
    if (!prev) {
      byInstant.set(key, snap);
      return;
    }
    byInstant.set(key, {
      id: prev.id < snap.id ? prev.id : snap.id,
      createdAt: snap.createdAt,
      reason: prev.id <= snap.id ? prev.reason : snap.reason,
      sizeBytes: Math.max(prev.sizeBytes, snap.sizeBytes),
      clipCount: Math.max(prev.clipCount, snap.clipCount),
      pinned: prev.pinned || snap.pinned,
    });
  });
  return [...byInstant.values()].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/**
 * Plan retention. Pinned snapshots are always retained and do not consume `keep`.
 * Among unpinned snapshots the newest `keep` are retained; older ones become
 * removal candidates (oldest-first). Nothing is deleted.
 */
export function planPrune(snapshots, { keep } = {}) {
  if (!Number.isInteger(keep) || keep < 0) fail('keep must be a non-negative integer');
  const sorted = normalizeSnapshots(snapshots);
  const retained = [];
  const removeCandidates = [];
  let unpinnedKept = 0;
  for (const snap of sorted) {
    if (snap.pinned) retained.push(snap);
    else if (unpinnedKept < keep) {
      retained.push(snap);
      unpinnedKept += 1;
    } else removeCandidates.push(snap);
  }
  removeCandidates.reverse(); // oldest-first
  return {
    keep,
    retainedCount: retained.length,
    retained,
    removeCandidates,
    removeCandidateIds: removeCandidates.map((snap) => snap.id),
  };
}

/** Build the pre-restore automatic backup command followed by the restore command. */
export function planRestore(snapshots, { snapshotId, platform = DEFAULT_PLATFORM, preBackupReason } = {}) {
  if (typeof snapshotId !== 'string' || !snapshotId.trim()) fail('snapshotId must be a non-empty string');
  const adapter = PLATFORMS[platform];
  if (!adapter) fail(`unknown platform: ${String(platform)}`);
  const normalized = normalizeSnapshots(snapshots);
  const id = snapshotId.trim();
  const target = normalized.find((snap) => snap.id === id);
  if (!target) fail(`snapshot not found: ${id}`);
  const reason = preBackupReason === undefined ? `auto-before-restore:${target.id}` : preBackupReason;
  if (typeof reason !== 'string' || !reason.trim()) fail('preBackupReason must be a non-empty string');
  const quote = adapter.quote;
  const preBackupCommand = `monta project backup --reason ${quote(reason.trim())} --tag pre-restore`;
  const restoreCommand = `monta project restore --snapshot ${quote(target.id)}`;
  return {
    platform: adapter.id,
    target,
    preBackupCommand,
    restoreCommand,
    commands: [preBackupCommand, restoreCommand],
  };
}

/** Serialize normalized snapshots to JSON (stable round-trip). */
export function stringifySnapshots(snapshots) {
  return JSON.stringify(normalizeSnapshots(snapshots));
}

/** Parse and validate snapshots from JSON. */
export function parseSnapshots(json) {
  if (typeof json !== 'string') fail('json must be a string');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    fail(`json parse error: ${error.message}`);
  }
  return normalizeSnapshots(parsed);
}

/** JSON-in / JSON-out operations shared by UI, AI API, and recipes. */
export const OPERATIONS = Object.freeze({
  listSnapshots: (payload) => normalizeSnapshots(payload.snapshots),
  planPrune: (payload) => planPrune(payload.snapshots, { keep: payload.keep }),
  planRestore: (payload) =>
    planRestore(payload.snapshots, {
      snapshotId: payload.snapshotId,
      platform: payload.platform,
      preBackupReason: payload.preBackupReason,
    }),
  stringifySnapshots: (payload) => stringifySnapshots(payload.snapshots),
  parseSnapshots: (payload) => parseSnapshots(payload.json),
});

export function runOperation(op, payload = {}) {
  if (typeof op !== 'string' || !Object.hasOwn(OPERATIONS, op)) fail(`unknown operation: ${String(op)}`);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('payload must be an object');
  return OPERATIONS[op](payload);
}
/** Recipe/AI instruction entry point: JSON string {"op": ..., "payload": ...}. */
export function runInstruction(json) {
  if (typeof json !== 'string') fail('instruction must be a JSON string');
  let instruction;
  try {
    instruction = JSON.parse(json);
  } catch (error) {
    fail(`instruction parse error: ${error.message}`);
  }
  if (!instruction || typeof instruction !== 'object' || Array.isArray(instruction)) {
    fail('instruction must be an object with op and payload');
  }
  return runOperation(instruction.op, instruction.payload ?? {});
}
