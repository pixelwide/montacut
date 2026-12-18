// Pure export-history model for MontaCut recent-export UI.
// No DOM, Node, or platform APIs: paths/encoders stay behind integration boundaries.
const STATUSES = new Set(['done', 'failed']);
const OPERATION_TYPES = Object.freeze(['list', 'record', 'retry', 'retryFailed', 'serialize', 'deserialize']);
const OPS = new Set(OPERATION_TYPES);

const isText = (v) => typeof v === 'string' && v.trim().length > 0;
const toMs = (v) => (typeof v === 'number' ? v : Date.parse(v));
const keyOf = (e) => `${e.preset}\u0000${e.outputPath}`;

function normalizeEntry(raw, label = 'entry') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError(`${label}: object required`);
  if (!isText(raw.preset)) throw new TypeError(`${label}.preset: non-empty string required`);
  if (!isText(raw.outputPath)) throw new TypeError(`${label}.outputPath: non-empty string required`);
  if (!STATUSES.has(raw.status)) throw new TypeError(`${label}.status: done|failed required`);
  if (typeof raw.durationMs !== 'number' || !Number.isFinite(raw.durationMs) || raw.durationMs < 0) {
    throw new TypeError(`${label}.durationMs: non-negative finite number required`);
  }
  const completedAt = toMs(raw.completedAt);
  if (typeof completedAt !== 'number' || !Number.isFinite(completedAt) || completedAt < 0) {
    throw new TypeError(`${label}.completedAt: timestamp or date string required`);
  }
  const count = raw.count === undefined ? 1 : raw.count;
  if (!Number.isInteger(count) || count < 1) throw new TypeError(`${label}.count: positive integer required`);
  if (raw.id !== undefined && !isText(raw.id)) throw new TypeError(`${label}.id: non-empty string required`);
  if (raw.error !== undefined && typeof raw.error !== 'string') throw new TypeError(`${label}.error: string required`);
  const entry = {
    id: raw.id ? raw.id : `${raw.preset.trim()}::${raw.outputPath}`,
    preset: raw.preset.trim(),
    outputPath: raw.outputPath,
    status: raw.status,
    durationMs: raw.durationMs,
    completedAt,
    count,
  };
  if (raw.error) entry.error = raw.error;
  return entry;
}

function buildHistory(entries, maxItems) {
  if (!Number.isInteger(maxItems) || maxItems < 1) throw new TypeError('maxItems: positive integer required');
  if (!Array.isArray(entries)) throw new TypeError('entries: array required');
  const byKey = new Map();
  for (const raw of entries) {
    const entry = normalizeEntry(raw);
    const key = keyOf(entry);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, entry);
      continue;
    }
    const latest = entry.completedAt >= prev.completedAt ? entry : prev;
    const merged = { ...latest, id: prev.id, count: prev.count + entry.count };
    byKey.set(key, merged);
  }
  const sorted = [...byKey.values()].sort(
    (a, b) => b.completedAt - a.completedAt || a.id.localeCompare(b.id),
  );
  return { version: 1, maxItems, entries: sorted.slice(0, maxItems) };
}

function assertHistory(history) {
  if (!history || typeof history !== 'object' || history.version !== 1) {
    throw new TypeError('history: version 1 object required');
  }
  return buildHistory(history.entries, history.maxItems);
}

export function createHistory({ maxItems = 20, entries = [] } = {}) {
  return buildHistory(entries, maxItems);
}

export function recordExport(history, input) {
  const base = assertHistory(history);
  const run = normalizeEntry(input);
  const prev = base.entries.find((e) => keyOf(e) === keyOf(run));
  const merged = prev ? { ...run, id: prev.id, count: prev.count + run.count } : run;
  const rest = prev ? base.entries.filter((e) => e !== prev) : base.entries;
  const sorted = [merged, ...rest].sort(
    (a, b) => b.completedAt - a.completedAt || a.id.localeCompare(b.id),
  );
  return { ...base, entries: sorted.slice(0, base.maxItems) };
}

export function listHistory(history, { status, exists } = {}) {
  const base = assertHistory(history);
  if (status !== undefined && !STATUSES.has(status)) {
    throw new TypeError('status: done|failed required');
  }
  if (exists !== undefined && typeof exists !== 'function') {
    throw new TypeError('exists: function required');
  }
  return base.entries
    .filter((e) => status === undefined || e.status === status)
    .map((e) => {
      const present = exists ? Boolean(exists(e.outputPath)) : null;
      return { ...e, fileExists: present, missingFile: present === false };
    });
}

export function retryCommand(entry) {
  const e = normalizeEntry(entry);
  return {
    action: 'export',
    preset: e.preset,
    outputPath: e.outputPath,
    overwrite: true,
    retry: e.status === 'failed',
    sourceId: e.id,
  };
}

export function retryFailed(history) {
  const base = assertHistory(history);
  return base.entries.filter((e) => e.status === 'failed').map(retryCommand);
}

export function serializeHistory(history) {
  return JSON.stringify(assertHistory(history));
}

export function deserializeHistory(json) {
  if (typeof json !== 'string') throw new TypeError('json: string required');
  let raw;
  try {
    raw = JSON.parse(json);
  } catch (err) {
    throw new TypeError(`json: invalid JSON (${err.message})`);
  }
  return assertHistory(raw);
}

// AI API / recipe entry point: one declarative op maps to the same pure operations.
export function runHistoryOperation(history, op) {
  if (!op || typeof op !== 'object' || !OPS.has(op.type)) {
    throw new TypeError(`op.type: ${OPERATION_TYPES.join('|')} required`);
  }
  switch (op.type) {
    case 'list':
      return listHistory(history, { status: op.status, exists: op.exists });
    case 'record':
      return recordExport(history, op.entry);
    case 'retry':
      return retryCommand(op.entry);
    case 'retryFailed':
      return retryFailed(history);
    case 'serialize':
      return serializeHistory(history);
    case 'deserialize':
      return deserializeHistory(op.json);
  }
}

export { OPERATION_TYPES };
