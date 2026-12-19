// MontaCut project auto-backup restore point manager (pure DOM-free ESM).
// All inputs/outputs are JSON-serializable so UI, AI API, and recipes share rules.

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
export const DEFAULT_LIMIT = 10;
/** Platform-dependent path/quoting/shortcut lives ONLY here (replaceable boundary). */
const posixQuote = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
const posixJoin = (root, name) => `${root}/${name}`;
const platform = (id, status, backupRoot, restoreShortcut, join, quote) =>
  Object.freeze({ id, status, backupRoot, restoreShortcut, join, quote });
export const PLATFORMS = Object.freeze({
  darwin: platform('darwin', 'primary: tested mac baseline', '~/Library/Application Support/MontaCut/backups', 'Cmd+Shift+R', posixJoin, posixQuote),
  linux: platform('linux', 'untested: mac-first policy', '~/.local/share/montacut/backups', 'Ctrl+Shift+R', posixJoin, posixQuote),
  win32: platform('win32', 'untested: replaceable stub', '%APPDATA%\\MontaCut\\backups', 'Ctrl+Shift+R',
    (root, name) => `${root}\\${name}`, (v) => `"${String(v).replace(/"/g, '\\"')}"`),
});
export const DEFAULT_PLATFORM = 'darwin';
export const MAC_ONLY = Object.freeze([
  'darwin is the only tested platform',
  'default backup root and restore shortcut are mac values',
  'win32/linux path separators, quoting, and shortcuts are untested stubs',
]);
function fail(message) { throw new TypeError(`invalid input: ${message}`); }
function isObject(value) { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }
function parseIso(value, field) {
  if (typeof value !== 'string' || !ISO_DATE.test(value) || Number.isNaN(Date.parse(value))) {
    fail(`${field} must be an ISO-8601 date string with timezone`);
  }
  return new Date(Date.parse(value)).toISOString();
}
function assertPoint(raw, index, { allowMissingId = false } = {}) {
  const label = `points[${index}]`;
  if (!isObject(raw)) fail(`${label} must be an object`);
  const { id, createdAt, reason, summary, pinned = false, revision = null } = raw;
  if (!(id === undefined && allowMissingId) && (typeof id !== 'string' || !id.trim())) {
    fail(`${label}.id must be a non-empty string`);
  }
  const at = parseIso(createdAt, `${label}.createdAt`);
  if (typeof reason !== 'string' || !reason.trim()) fail(`${label}.reason must be a non-empty string`);
  if (typeof summary !== 'string' || !summary.trim()) fail(`${label}.summary must be a non-empty string`);
  if (typeof pinned !== 'boolean') fail(`${label}.pinned must be a boolean`);
  if (revision !== null && (typeof revision !== 'string' || !revision.trim())) {
    fail(`${label}.revision must be a non-empty string or null`);
  }
  return {
    id: id === undefined ? `rp-${Date.parse(at)}` : id.trim(), createdAt: at,
    reason: reason.trim(), summary: summary.trim(), pinned,
    revision: revision === null ? null : revision.trim(),
  };
}
/** Validate, merge points sharing one instant, reject duplicate ids, sort newest-first. */
export function normalizeRestorePoints(list) {
  if (!Array.isArray(list)) fail('points must be an array');
  const byInstant = new Map();
  const idToInstant = new Map();
  list.forEach((raw, index) => {
    const point = assertPoint(raw, index);
    const key = String(Date.parse(point.createdAt));
    const seenKey = idToInstant.get(point.id);
    if (seenKey !== undefined && seenKey !== key) fail(`duplicate id at different times: ${point.id}`);
    idToInstant.set(point.id, key);
    const prev = byInstant.get(key);
    if (!prev) { byInstant.set(key, point); return; }
    const [base, other] = prev.id <= point.id ? [prev, point] : [point, prev];
    byInstant.set(key, { ...base, pinned: prev.pinned || point.pinned, revision: base.revision ?? other.revision });
  });
  return [...byInstant.values()].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}
/** Keep pinned always; keep newest `limit` unpinned; report removed oldest-first. */
export function planRetention(points, { limit = DEFAULT_LIMIT } = {}) {
  if (!Number.isInteger(limit) || limit < 0) fail('limit must be a non-negative integer');
  const sorted = normalizeRestorePoints(points);
  const kept = [];
  const removed = [];
  let unpinnedKept = 0;
  for (const point of sorted) {
    if (point.pinned || unpinnedKept < limit) {
      kept.push(point);
      if (!point.pinned) unpinnedKept += 1;
    } else removed.push(point);
  }
  return { limit, points: kept, removed: removed.reverse() };
}
/** Add a point (id optional/derived), merge duplicate instants, then apply retention. */
export function addRestorePoint(points, raw, { limit = DEFAULT_LIMIT } = {}) {
  if (!Array.isArray(points)) fail('points must be an array');
  if (!isObject(raw)) fail('point must be an object');
  const point = assertPoint(raw, points.length, { allowMissingId: true });
  const merged = normalizeRestorePoints([...points, point]);
  const key = String(Date.parse(point.createdAt));
  const added = merged.find((entry) => String(Date.parse(entry.createdAt)) === key);
  const result = planRetention(merged, { limit });
  return { point: added, points: result.points, removed: result.removed };
}
/** Sorted/searchable list view: newest-first default; query matches id/reason/summary. */
export function listRestorePoints(points, { query = '', pinnedOnly = false, from, to, sort = 'newest' } = {}) {
  if (typeof query !== 'string') fail('query must be a string');
  if (typeof pinnedOnly !== 'boolean') fail('pinnedOnly must be a boolean');
  if (sort !== 'newest' && sort !== 'oldest') fail('sort must be "newest" or "oldest"');
  const fromIso = from === undefined ? null : parseIso(from, 'from');
  const toIso = to === undefined ? null : parseIso(to, 'to');
  const needle = query.trim().toLowerCase();
  const filtered = normalizeRestorePoints(points).filter((point) => {
    if (pinnedOnly && !point.pinned) return false;
    if (fromIso !== null && point.createdAt < fromIso) return false;
    if (toIso !== null && point.createdAt > toIso) return false;
    if (!needle) return true;
    return [point.id, point.reason, point.summary].some((text) => text.toLowerCase().includes(needle));
  });
  return sort === 'oldest' ? filtered.reverse() : filtered;
}
/** Decide whether current state must be auto-preserved before restoring a point. */
export function planRestore(points, { restorePointId, current = {}, platform = DEFAULT_PLATFORM } = {}) {
  if (typeof restorePointId !== 'string' || !restorePointId.trim()) fail('restorePointId must be a non-empty string');
  if (!isObject(current)) fail('current must be an object');
  const dirty = current.dirty ?? false;
  if (typeof dirty !== 'boolean') fail('current.dirty must be a boolean');
  const currentRevision = current.revision ?? null;
  if (currentRevision !== null && (typeof currentRevision !== 'string' || !currentRevision.trim())) {
    fail('current.revision must be a non-empty string or null');
  }
  const adapter = PLATFORMS[platform];
  if (!adapter) fail(`unknown platform: ${String(platform)}`);
  const target = normalizeRestorePoints(points).find((point) => point.id === restorePointId.trim());
  if (!target) fail(`restore point not found: ${restorePointId}`);
  const identical = !dirty && currentRevision !== null && target.revision !== null
    && currentRevision.trim() === target.revision;
  const mustPreserve = !identical;
  const preserveReason = mustPreserve ? `auto-before-restore:${target.id}` : null;
  const preserveName = `${target.id}-pre-restore`;
  const preserveRequest = mustPreserve
    ? { reason: preserveReason, name: preserveName, path: adapter.join(adapter.backupRoot, preserveName) }
    : null;
  const restoreCommand = `monta project restore --point ${adapter.quote(target.id)}`;
  const commands = mustPreserve
    ? [`monta project backup --reason ${adapter.quote(preserveReason)} --tag pre-restore`, restoreCommand]
    : [restoreCommand];
  return { platform: adapter.id, target, mustPreserve, preserveReason, preserveRequest, restoreCommand, commands };
}
/** Serialize normalized points to JSON (stable round-trip). */
export function stringifyRestorePoints(points) { return JSON.stringify(normalizeRestorePoints(points)); }
/** Parse and validate points from JSON. */
export function parseRestorePoints(json) {
  if (typeof json !== 'string') fail('json must be a string');
  let parsed;
  try { parsed = JSON.parse(json); } catch (error) { fail(`json parse error: ${error.message}`); }
  return normalizeRestorePoints(parsed);
}
/** JSON-in / JSON-out operations shared by UI, AI API, and recipes. */
export const OPERATIONS = Object.freeze({
  listRestorePoints: (payload) => listRestorePoints(payload.points, {
    query: payload.query, pinnedOnly: payload.pinnedOnly, from: payload.from, to: payload.to, sort: payload.sort,
  }),
  addRestorePoint: (payload) => addRestorePoint(payload.points, payload.point, { limit: payload.limit }),
  planRetention: (payload) => planRetention(payload.points, { limit: payload.limit }),
  planRestore: (payload) => planRestore(payload.points, {
    restorePointId: payload.restorePointId, current: payload.current, platform: payload.platform,
  }),
  stringifyRestorePoints: (payload) => stringifyRestorePoints(payload.points),
  parseRestorePoints: (payload) => parseRestorePoints(payload.json),
});
export function runOperation(op, payload = {}) {
  if (typeof op !== 'string' || !Object.hasOwn(OPERATIONS, op)) fail(`unknown operation: ${String(op)}`);
  if (!isObject(payload)) fail('payload must be an object');
  return OPERATIONS[op](payload);
}
/** Recipe/AI instruction entry point: JSON string {"op": ..., "payload": ...}. */
export function runInstruction(json) {
  if (typeof json !== 'string') fail('instruction must be a JSON string');
  let instruction;
  try { instruction = JSON.parse(json); } catch (error) { fail(`instruction parse error: ${error.message}`); }
  if (!isObject(instruction)) fail('instruction must be an object with op and payload');
  return runOperation(instruction.op, instruction.payload ?? {});
}
