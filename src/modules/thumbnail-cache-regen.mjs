// Pure, DOM-free thumbnail/waveform cache invalidation + regeneration queue for MontaCut.
// Platform-specific path handling is isolated behind a replaceable adapter (Mac-first default).
// No Node built-ins, no DOM, no filesystem, no timers: every export is deterministic and pure.

export const CACHE_REGEN_VERSION = 1;
export const CACHE_KEY_PREFIX = 'tcr1:';

export const CACHE_KINDS = Object.freeze(['thumbnail', 'waveform']);

export const RESOLUTION_TIERS = Object.freeze({
  low: Object.freeze({ id: 'low', widthPx: 80 }),
  medium: Object.freeze({ id: 'medium', widthPx: 160 }),
  high: Object.freeze({ id: 'high', widthPx: 320 }),
});

export const TASK_STATES = Object.freeze(['queued', 'running', 'succeeded', 'failed', 'canceled']);

export const INVALIDATION_REASONS = Object.freeze([
  'NO_CACHE_ENTRY',
  'INVALID_CACHE_ENTRY',
  'CACHE_KEY_MISMATCH',
  'SOURCE_PATH_CHANGED',
  'SOURCE_MTIME_CHANGED',
  'SOURCE_SIZE_CHANGED',
  'RANGE_CHANGED',
  'RESOLUTION_TIER_CHANGED',
  'KIND_CHANGED',
  'ENTRY_NOT_READY',
  'ORPHANED_CACHE_ENTRY',
]);

export const ISSUE_CODES = Object.freeze({
  INVALID_REQUEST: 'INVALID_REQUEST',
  INVALID_ENTRY: 'INVALID_ENTRY',
  INVALID_VIEWPORT: 'INVALID_VIEWPORT',
  INVALID_ACTION: 'INVALID_ACTION',
  UNKNOWN_ACTION: 'UNKNOWN_ACTION',
  DUPLICATE_CACHE_KEY: 'DUPLICATE_CACHE_KEY',
  TASK_NOT_FOUND: 'TASK_NOT_FOUND',
  TASK_NOT_RUNNING: 'TASK_NOT_RUNNING',
  TASK_NOT_CANCELABLE: 'TASK_NOT_CANCELABLE',
  TASK_EXHAUSTED: 'TASK_EXHAUSTED',
  INVALID_SERIALIZED_STATE: 'INVALID_SERIALIZED_STATE',
});

export const DEFAULT_QUEUE_OPTIONS = Object.freeze({
  concurrency: 2,
  maxAttempts: 3,
});

const STATE_KEYS = ['version', 'concurrency', 'maxAttempts', 'viewport', 'playheadSec', 'nextSeq', 'tasks'];
const TASK_KEYS = [
  'key', 'kind', 'sourcePath', 'mtimeMs', 'sizeBytes', 'range',
  'resolutionTier', 'state', 'attempts', 'maxAttempts', 'error', 'seq',
];
const ERROR_KEYS = ['message', 'code'];

// ---------------------------------------------------------------------------
// Platform boundary: path differences live here and can be replaced.
// Mac-first default: POSIX separator, case-sensitive keying, Unicode NFC.
// (macOS APFS may be case-insensitive; if the host needs case-folded keys,
// pass createPathAdapter({ id: 'mac-casefold', caseSensitive: false }).)
// ---------------------------------------------------------------------------

export function createPathAdapter({
  id = 'custom',
  separator = '/',
  caseSensitive = true,
  normalizeUnicode = true,
} = {}) {
  if (typeof id !== 'string' || id.length === 0) throw new TypeError('adapter id must be a non-empty string');
  if (separator !== '/' && separator !== '\\') {
    throw new RangeError("separator must be '/' or '\\\\'");
  }
  if (typeof caseSensitive !== 'boolean') throw new TypeError('caseSensitive must be a boolean');
  if (typeof normalizeUnicode !== 'boolean') throw new TypeError('normalizeUnicode must be a boolean');
  return Object.freeze({
    id,
    separator,
    caseSensitive,
    normalizeUnicode,
    normalize(raw) {
      return normalizePathWith(raw, { separator, caseSensitive, normalizeUnicode });
    },
  });
}

export const MAC_PATH_ADAPTER = createPathAdapter({
  id: 'mac-posix',
  separator: '/',
  caseSensitive: true,
  normalizeUnicode: true,
});

export const DEFAULT_PATH_ADAPTER = MAC_PATH_ADAPTER;

function normalizePathWith(raw, adapter) {
  if (typeof raw !== 'string') throw new TypeError('sourcePath must be a string');
  if (raw.length === 0) throw new RangeError('sourcePath must not be empty');
  let value = adapter.normalizeUnicode ? raw.normalize('NFC') : raw;
  if (adapter.separator === '\\') value = value.replace(/\\/g, '/');
  const absolute = value.startsWith('/');
  const segments = [];
  for (const part of value.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (segments.length > 0 && segments[segments.length - 1] !== '..') segments.pop();
      else if (!absolute) segments.push('..');
      continue;
    }
    segments.push(part);
  }
  let out = segments.join('/');
  if (absolute) out = `/${out}`;
  if (out === '') out = absolute ? '/' : '.';
  if (!adapter.caseSensitive) out = out.toLowerCase();
  return out;
}

export function normalizeSourcePath(sourcePath, adapter = MAC_PATH_ADAPTER) {
  if (adapter === null || typeof adapter !== 'object' || typeof adapter.normalize !== 'function') {
    throw new TypeError('adapter must provide normalize(raw)');
  }
  return adapter.normalize(sourcePath);
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function assertObject(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object`);
  }
}

function assertKnownKeys(obj, allowed, label) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) throw new RangeError(`unknown ${label} key: ${key}`);
  }
}

function normalizeZero(value) {
  return Object.is(value, -0) ? 0 : value;
}

function assertFiniteNumber(name, value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  return normalizeZero(value);
}

function assertNonNegativeNumber(name, value) {
  const n = assertFiniteNumber(name, value);
  if (n < 0) throw new RangeError(`${name} must be >= 0`);
  return n;
}

function assertIntegerInRange(name, value, min, max) {
  if (!Number.isInteger(value)) throw new TypeError(`${name} must be an integer`);
  if (value < min || value > max) throw new RangeError(`${name} must be within [${min}, ${max}]`);
  return value;
}

export function normalizeRange(range, label = 'range') {
  assertObject(range, label);
  const startSec = assertNonNegativeNumber(`${label}.startSec`, range.startSec);
  const endSec = assertFiniteNumber(`${label}.endSec`, range.endSec);
  if (endSec <= startSec) throw new RangeError(`${label}.endSec must be > ${label}.startSec`);
  return Object.freeze({ startSec, endSec });
}

export function normalizeViewport(viewport, label = 'viewport') {
  assertObject(viewport, label);
  const startSec = assertNonNegativeNumber(`${label}.startSec`, viewport.startSec);
  const endSec = assertFiniteNumber(`${label}.endSec`, viewport.endSec);
  if (endSec <= startSec) throw new RangeError(`${label}.endSec must be > ${label}.startSec`);
  return Object.freeze({ startSec, endSec });
}

function normalizeSpec(input, adapter = MAC_PATH_ADAPTER) {
  assertObject(input, 'cache spec');
  if (!CACHE_KINDS.includes(input.kind)) {
    throw new RangeError(`kind must be one of: ${CACHE_KINDS.join(', ')}`);
  }
  if (!Object.hasOwn(RESOLUTION_TIERS, input.resolutionTier)) {
    throw new RangeError(`unknown resolutionTier: ${String(input.resolutionTier)}`);
  }
  if (!Number.isInteger(input.sizeBytes)) {
    throw new TypeError('sizeBytes must be an integer');
  }
  if (input.sizeBytes < 0) throw new RangeError('sizeBytes must be >= 0');
  const sourcePath = normalizeSourcePath(input.sourcePath, adapter);
  const mtimeMs = assertNonNegativeNumber('mtimeMs', input.mtimeMs);
  const range = normalizeRange(input.range);
  return Object.freeze({
    kind: input.kind,
    sourcePath,
    mtimeMs,
    sizeBytes: input.sizeBytes,
    range,
    resolutionTier: input.resolutionTier,
  });
}

// ---------------------------------------------------------------------------
// Cache key + entry creation / parsing
// ---------------------------------------------------------------------------

/**
 * Build a deterministic cache key from:
 * kind + normalized source path + mtimeMs + sizeBytes + range + resolution tier.
 */
export function createCacheKey(input, options = {}) {
  const adapter = options.adapter ?? MAC_PATH_ADAPTER;
  const spec = normalizeSpec(input, adapter);
  return CACHE_KEY_PREFIX + JSON.stringify([
    1,
    spec.kind,
    spec.sourcePath,
    spec.mtimeMs,
    spec.sizeBytes,
    spec.range.startSec,
    spec.range.endSec,
    spec.resolutionTier,
  ]);
}

export function parseCacheKey(key) {
  if (typeof key !== 'string') throw new TypeError('cache key must be a string');
  if (!key.startsWith(CACHE_KEY_PREFIX)) throw new RangeError('unknown cache key prefix');
  let parsed;
  try {
    parsed = JSON.parse(key.slice(CACHE_KEY_PREFIX.length));
  } catch (error) {
    throw new SyntaxError(`invalid cache key JSON: ${error.message}`);
  }
  if (!Array.isArray(parsed) || parsed.length !== 8 || parsed[0] !== 1) {
    throw new RangeError('invalid cache key payload');
  }
  const [, kind, sourcePath, mtimeMs, sizeBytes, startSec, endSec, resolutionTier] = parsed;
  if (!CACHE_KINDS.includes(kind)) throw new RangeError('invalid cache key kind');
  if (typeof sourcePath !== 'string' || sourcePath.length === 0) throw new RangeError('invalid cache key sourcePath');
  const spec = normalizeSpec({
    kind,
    sourcePath,
    mtimeMs,
    sizeBytes,
    range: { startSec, endSec },
    resolutionTier,
  }, MAC_PATH_ADAPTER);
  return Object.freeze({ version: 1, ...spec });
}

export function createCacheEntry(input, options = {}) {
  assertObject(input, 'cache entry input');
  const spec = normalizeSpec(input, options.adapter ?? MAC_PATH_ADAPTER);
  const key = createCacheKey(spec, options);
  const status = input.status ?? 'ready';
  if (typeof status !== 'string' || status.length === 0) {
    throw new TypeError('cache entry status must be a non-empty string');
  }
  return Object.freeze({ ...spec, key, status });
}

function readEntrySpec(entry, adapter = MAC_PATH_ADAPTER) {
  assertObject(entry, 'cache entry');
  const hasSpecFields = (
    entry.kind !== undefined &&
    entry.sourcePath !== undefined &&
    entry.mtimeMs !== undefined &&
    entry.sizeBytes !== undefined &&
    entry.range !== undefined &&
    entry.resolutionTier !== undefined
  );
  if (hasSpecFields) return normalizeSpec(entry, adapter);
  if (typeof entry.key === 'string') {
    const parsed = parseCacheKey(entry.key);
    return normalizeSpec(parsed, adapter);
  }
  throw new TypeError('cache entry must include spec fields or a valid key');
}

// ---------------------------------------------------------------------------
// Invalidation judgement
// ---------------------------------------------------------------------------

export function checkCacheEntry({ entry, request, adapter = MAC_PATH_ADAPTER } = {}) {
  const spec = normalizeSpec(request, adapter);
  const key = createCacheKey(spec, { adapter });
  const issues = [];
  if (entry == null) {
    return {
      key,
      entryKey: null,
      hit: false,
      stale: false,
      needsRegen: true,
      reasons: ['NO_CACHE_ENTRY'],
      issues,
    };
  }
  let entrySpec;
  try {
    entrySpec = readEntrySpec(entry, adapter);
  } catch (error) {
    issues.push({ code: ISSUE_CODES.INVALID_ENTRY, severity: 'warning', message: error.message });
    return {
      key,
      entryKey: typeof entry?.key === 'string' ? entry.key : null,
      hit: false,
      stale: true,
      needsRegen: true,
      reasons: ['INVALID_CACHE_ENTRY'],
      issues,
    };
  }
  const reasons = [];
  if (entrySpec.kind !== spec.kind) reasons.push('KIND_CHANGED');
  if (entrySpec.sourcePath !== spec.sourcePath) reasons.push('SOURCE_PATH_CHANGED');
  if (entrySpec.mtimeMs !== spec.mtimeMs) reasons.push('SOURCE_MTIME_CHANGED');
  if (entrySpec.sizeBytes !== spec.sizeBytes) reasons.push('SOURCE_SIZE_CHANGED');
  if (entrySpec.range.startSec !== spec.range.startSec || entrySpec.range.endSec !== spec.range.endSec) {
    reasons.push('RANGE_CHANGED');
  }
  if (entrySpec.resolutionTier !== spec.resolutionTier) reasons.push('RESOLUTION_TIER_CHANGED');

  let entryKey;
  if (typeof entry.key === 'string') entryKey = entry.key;
  else {
    try {
      entryKey = createCacheKey(entrySpec, { adapter });
    } catch (error) {
      entryKey = null;
      issues.push({ code: ISSUE_CODES.INVALID_ENTRY, severity: 'warning', message: error.message });
    }
  }
  if (entryKey !== key && reasons.length === 0) reasons.push('CACHE_KEY_MISMATCH');
  if (entry.status !== undefined && entry.status !== 'ready') reasons.push('ENTRY_NOT_READY');

  const hit = reasons.length === 0 && entryKey === key;
  return {
    key,
    entryKey,
    hit,
    stale: !hit,
    needsRegen: !hit,
    reasons,
    issues,
  };
}

function toEntryArray(cachedEntries) {
  if (cachedEntries == null) return [];
  if (Array.isArray(cachedEntries)) return cachedEntries;
  if (cachedEntries instanceof Map) return [...cachedEntries.values()];
  if (typeof cachedEntries === 'object') return Object.values(cachedEntries);
  return [cachedEntries];
}

/**
 * Evaluate a batch of timeline requests against cached entries.
 * Returns hit/stale/miss/orphan classification plus deduped regen requests.
 */
export function detectCacheInvalidation({
  requests = [],
  cachedEntries = [],
  adapter = MAC_PATH_ADAPTER,
} = {}) {
  const issues = [];
  const rawRequests = Array.isArray(requests) ? requests : [];
  if (!Array.isArray(requests)) {
    issues.push({ code: ISSUE_CODES.INVALID_REQUEST, severity: 'error', message: 'requests must be an array' });
  }

  const rawEntries = toEntryArray(cachedEntries);
  const entries = [];
  const entryByKey = new Map();
  for (let i = 0; i < rawEntries.length; i += 1) {
    const raw = rawEntries[i];
    try {
      const spec = readEntrySpec(raw, adapter);
      const key = typeof raw.key === 'string' ? raw.key : createCacheKey(spec, { adapter });
      if (entryByKey.has(key)) {
        issues.push({
          code: ISSUE_CODES.DUPLICATE_CACHE_KEY,
          severity: 'warning',
          key,
          message: `duplicate cached entry for key at index ${i}`,
        });
        continue;
      }
      const record = { raw, spec, key };
      entries.push(record);
      entryByKey.set(key, record);
    } catch (error) {
      issues.push({
        code: ISSUE_CODES.INVALID_ENTRY,
        severity: 'warning',
        index: i,
        message: error.message,
      });
    }
  }

  const matchedEntryKeys = new Set();
  const results = [];
  const regenRequests = [];
  const seenRegenKeys = new Set();
  const duplicateRegenKeys = [];

  for (let index = 0; index < rawRequests.length; index += 1) {
    let spec;
    let key;
    try {
      spec = normalizeSpec(rawRequests[index], adapter);
      key = createCacheKey(spec, { adapter });
    } catch (error) {
      issues.push({
        code: ISSUE_CODES.INVALID_REQUEST,
        severity: 'error',
        index,
        message: error.message,
      });
      results.push({
        index,
        ok: false,
        key: null,
        kind: null,
        hit: false,
        stale: false,
        needsRegen: false,
        reasons: ['INVALID_REQUEST'],
        matchedEntryKey: null,
        issues: [{ code: ISSUE_CODES.INVALID_REQUEST, severity: 'error', message: error.message }],
      });
      continue;
    }

    let entryRecord = entryByKey.get(key) ?? null;
    if (entryRecord) {
      matchedEntryKeys.add(entryRecord.key);
    } else {
      // Look for a previous entry for the same source so we can report field-level reasons.
      const candidates = entries.filter((record) => (
        record.spec.kind === spec.kind &&
        record.spec.sourcePath === spec.sourcePath &&
        !matchedEntryKeys.has(record.key)
      ));
      if (candidates.length > 0) {
        candidates.sort((a, b) => {
          const aExact = a.spec.range.startSec === spec.range.startSec &&
            a.spec.range.endSec === spec.range.endSec &&
            a.spec.resolutionTier === spec.resolutionTier;
          const bExact = b.spec.range.startSec === spec.range.startSec &&
            b.spec.range.endSec === spec.range.endSec &&
            b.spec.resolutionTier === spec.resolutionTier;
          if (aExact !== bExact) return aExact ? -1 : 1;
          return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
        });
        entryRecord = candidates[0];
        matchedEntryKeys.add(entryRecord.key);
      }
    }

    const check = checkCacheEntry({
      entry: entryRecord ? entryRecord.raw : null,
      request: spec,
      adapter,
    });
    const resultIssues = check.issues;
    if (resultIssues.length > 0) issues.push(...resultIssues);

    const result = {
      index,
      ok: true,
      key,
      kind: spec.kind,
      range: { ...spec.range },
      resolutionTier: spec.resolutionTier,
      hit: check.hit,
      stale: !check.hit && entryRecord !== null,
      needsRegen: check.needsRegen,
      reasons: check.reasons,
      matchedEntryKey: entryRecord ? entryRecord.key : null,
      issues: resultIssues,
    };
    results.push(result);

    if (result.needsRegen) {
      if (seenRegenKeys.has(key)) {
        duplicateRegenKeys.push(key);
      } else {
        seenRegenKeys.add(key);
        regenRequests.push(rawRequests[index]);
      }
    }
  }

  const orphaned = [];
  for (const record of entries) {
    if (!matchedEntryKeys.has(record.key)) {
      orphaned.push({
        key: record.key,
        reason: 'ORPHANED_CACHE_ENTRY',
        kind: record.spec.kind,
        sourcePath: record.spec.sourcePath,
        entry: record.raw,
      });
    }
  }

  return {
    ok: issues.every((issue) => issue.severity !== 'error'),
    results,
    hits: results.filter((result) => result.hit),
    stale: results.filter((result) => result.stale),
    misses: results.filter((result) => !result.hit && result.matchedEntryKey === null),
    orphaned,
    keysToRegen: regenRequests.map((request) => createCacheKey(request, { adapter })),
    regenRequests,
    duplicateRegenKeys,
    issues,
  };
}

/**
 * Standalone source-change invalidation check: compare an existing cached entry
 * with the current source metadata (path / mtime / size).
 */
export function invalidateOnSourceChange({ entry, source, adapter = MAC_PATH_ADAPTER } = {}) {
  const entrySpec = readEntrySpec(entry, adapter);
  assertObject(source, 'source');
  const previousKey = typeof entry.key === 'string'
    ? entry.key
    : createCacheKey(entrySpec, { adapter });
  const nextSpec = normalizeSpec({
    kind: entrySpec.kind,
    sourcePath: source.sourcePath ?? entrySpec.sourcePath,
    mtimeMs: source.mtimeMs ?? entrySpec.mtimeMs,
    sizeBytes: source.sizeBytes ?? entrySpec.sizeBytes,
    range: entrySpec.range,
    resolutionTier: entrySpec.resolutionTier,
  }, adapter);
  const reasons = [];
  if (nextSpec.sourcePath !== entrySpec.sourcePath) reasons.push('SOURCE_PATH_CHANGED');
  if (nextSpec.mtimeMs !== entrySpec.mtimeMs) reasons.push('SOURCE_MTIME_CHANGED');
  if (nextSpec.sizeBytes !== entrySpec.sizeBytes) reasons.push('SOURCE_SIZE_CHANGED');
  const nextKey = createCacheKey(nextSpec, { adapter });
  return {
    invalidated: reasons.length > 0,
    stale: reasons.length > 0,
    reasons,
    previousKey,
    nextKey,
  };
}

// ---------------------------------------------------------------------------
// Viewport visibility + priority ordering
// ---------------------------------------------------------------------------

export function computeRangeVisibility(range, viewport, options = {}) {
  const r = normalizeRange(range);
  const v = normalizeViewport(viewport);
  const playheadSec = assertNonNegativeNumber('playheadSec', options.playheadSec ?? v.startSec);
  const overlapStart = Math.max(r.startSec, v.startSec);
  const overlapEnd = Math.min(r.endSec, v.endSec);
  const overlapSec = Math.max(0, overlapEnd - overlapStart);
  const visible = overlapSec > 0;
  let distanceToPlayheadSec = 0;
  if (playheadSec < r.startSec) distanceToPlayheadSec = r.startSec - playheadSec;
  else if (playheadSec > r.endSec) distanceToPlayheadSec = playheadSec - r.endSec;
  let distanceToViewportSec = 0;
  if (r.endSec < v.startSec) distanceToViewportSec = v.startSec - r.endSec;
  else if (r.startSec > v.endSec) distanceToViewportSec = r.startSec - v.endSec;
  return {
    visible,
    overlapSec,
    distanceToPlayheadSec,
    distanceToViewportSec,
  };
}

function normalizeKindOrder(kindOrder) {
  if (kindOrder === undefined) return CACHE_KINDS;
  if (!Array.isArray(kindOrder)) throw new TypeError('kindOrder must be an array');
  return kindOrder;
}

export function prioritizeRegenTasks(tasks, options = {}) {
  if (!Array.isArray(tasks)) throw new TypeError('tasks must be an array');
  const viewport = normalizeViewport(options.viewport ?? { startSec: 0, endSec: 60 });
  const playheadSec = assertNonNegativeNumber('playheadSec', options.playheadSec ?? viewport.startSec);
  const kindOrder = normalizeKindOrder(options.kindOrder);
  const kindRankOf = (kind) => {
    const idx = kindOrder.indexOf(kind);
    return idx === -1 ? kindOrder.length : idx;
  };

  const decorated = tasks.map((task) => {
    assertObject(task, 'task');
    const range = normalizeRange(task.range);
    if (!CACHE_KINDS.includes(task.kind)) {
      throw new RangeError(`task kind must be one of: ${CACHE_KINDS.join(', ')}`);
    }
    if (typeof task.key !== 'string' || task.key.length === 0) {
      throw new TypeError('task.key must be a non-empty string');
    }
    const visibility = computeRangeVisibility(range, viewport, { playheadSec });
    return {
      task: { ...task, range: { ...range } },
      priority: {
        visible: visibility.visible,
        overlapSec: visibility.overlapSec,
        distanceToPlayheadSec: visibility.distanceToPlayheadSec,
        distanceToViewportSec: visibility.distanceToViewportSec,
        kindRank: kindRankOf(task.kind),
        rank: -1,
      },
      range,
    };
  });

  decorated.sort((a, b) => {
    const pa = a.priority;
    const pb = b.priority;
    if (pa.visible !== pb.visible) return pa.visible ? -1 : 1;
    const aDistance = pa.visible ? pa.distanceToPlayheadSec : pa.distanceToViewportSec;
    const bDistance = pb.visible ? pb.distanceToPlayheadSec : pb.distanceToViewportSec;
    if (aDistance !== bDistance) return aDistance - bDistance;
    if (pa.overlapSec !== pb.overlapSec) return pb.overlapSec - pa.overlapSec;
    if (pa.kindRank !== pb.kindRank) return pa.kindRank - pb.kindRank;
    if (a.range.startSec !== b.range.startSec) return a.range.startSec - b.range.startSec;
    return a.task.key < b.task.key ? -1 : a.task.key > b.task.key ? 1 : 0;
  });

  return decorated.map((item, index) => ({
    ...item.task,
    priority: { ...item.priority, rank: index },
  }));
}

// ---------------------------------------------------------------------------
// Queue state + pure state transitions
// ---------------------------------------------------------------------------

function cloneTask(task) {
  return {
    ...task,
    range: { startSec: task.range.startSec, endSec: task.range.endSec },
    error: task.error ? { ...task.error } : null,
  };
}

function cloneState(state) {
  return {
    version: state.version,
    concurrency: state.concurrency,
    maxAttempts: state.maxAttempts,
    viewport: { startSec: state.viewport.startSec, endSec: state.viewport.endSec },
    playheadSec: state.playheadSec,
    nextSeq: state.nextSeq,
    tasks: state.tasks.map(cloneTask),
  };
}

function assertQueueState(state) {
  if (state === null || typeof state !== 'object' || Array.isArray(state)) {
    throw new TypeError('queue state must be an object');
  }
  if (state.version !== CACHE_REGEN_VERSION) {
    throw new RangeError(`unsupported queue state version: ${String(state.version)}`);
  }
  assertIntegerInRange('concurrency', state.concurrency, 1, 16);
  assertIntegerInRange('maxAttempts', state.maxAttempts, 1, 10);
  normalizeViewport(state.viewport);
  assertNonNegativeNumber('playheadSec', state.playheadSec);
  assertIntegerInRange('nextSeq', state.nextSeq, 1, Number.MAX_SAFE_INTEGER);
  if (!Array.isArray(state.tasks)) throw new TypeError('state.tasks must be an array');
}

export function createRegenQueueState(options = {}) {
  assertObject(options, 'options');
  const concurrency = options.concurrency ?? DEFAULT_QUEUE_OPTIONS.concurrency;
  const maxAttempts = options.maxAttempts ?? DEFAULT_QUEUE_OPTIONS.maxAttempts;
  assertIntegerInRange('concurrency', concurrency, 1, 16);
  assertIntegerInRange('maxAttempts', maxAttempts, 1, 10);
  const viewport = normalizeViewport(options.viewport ?? { startSec: 0, endSec: 60 });
  const playheadSec = assertNonNegativeNumber('playheadSec', options.playheadSec ?? viewport.startSec);
  return {
    version: CACHE_REGEN_VERSION,
    concurrency,
    maxAttempts,
    viewport,
    playheadSec,
    nextSeq: 1,
    tasks: [],
  };
}

function createTaskFromSpec(spec, key, state, attempts = 0) {
  const seq = state.nextSeq;
  state.nextSeq += 1;
  return {
    key,
    kind: spec.kind,
    sourcePath: spec.sourcePath,
    mtimeMs: spec.mtimeMs,
    sizeBytes: spec.sizeBytes,
    range: { startSec: spec.range.startSec, endSec: spec.range.endSec },
    resolutionTier: spec.resolutionTier,
    state: 'queued',
    attempts,
    maxAttempts: state.maxAttempts,
    error: null,
    seq,
  };
}

/**
 * Add regen requests to the queue. One task per cache key:
 * queued/running/succeeded keys are skipped as duplicates; canceled keys are requeued;
 * failed keys are skipped unless options.retryFailed === true.
 */
export function enqueueRegenTasks(state, requests = [], options = {}) {
  assertQueueState(state);
  const adapter = options.adapter ?? MAC_PATH_ADAPTER;
  const next = cloneState(state);
  const issues = [];
  const addedKeys = [];
  const duplicateKeys = [];
  const requeuedKeys = [];

  if (!Array.isArray(requests)) {
    issues.push({ code: ISSUE_CODES.INVALID_REQUEST, severity: 'error', message: 'requests must be an array' });
    return { state: next, addedKeys, duplicateKeys, requeuedKeys, issues };
  }

  const indexByKey = new Map(next.tasks.map((task, index) => [task.key, index]));
  const incomingKeys = new Set();

  for (let index = 0; index < requests.length; index += 1) {
    let spec;
    let key;
    try {
      spec = normalizeSpec(requests[index], adapter);
      key = createCacheKey(spec, { adapter });
    } catch (error) {
      issues.push({
        code: ISSUE_CODES.INVALID_REQUEST,
        severity: 'error',
        index,
        message: error.message,
      });
      continue;
    }
    if (incomingKeys.has(key)) {
      duplicateKeys.push(key);
      continue;
    }
    incomingKeys.add(key);

    if (indexByKey.has(key)) {
      const taskIndex = indexByKey.get(key);
      const existing = next.tasks[taskIndex];
      const canRequeueCanceled = existing.state === 'canceled';
      const canRequeueFailed = existing.state === 'failed' &&
        options.retryFailed === true &&
        existing.attempts < existing.maxAttempts;
      if (canRequeueCanceled || canRequeueFailed) {
        const attempts = canRequeueFailed ? existing.attempts : 0;
        next.tasks[taskIndex] = createTaskFromSpec(spec, key, next, attempts);
        requeuedKeys.push(key);
      } else {
        duplicateKeys.push(key);
      }
      continue;
    }

    const task = createTaskFromSpec(spec, key, next, 0);
    indexByKey.set(key, next.tasks.length);
    next.tasks.push(task);
    addedKeys.push(key);
  }

  return { state: next, addedKeys, duplicateKeys, requeuedKeys, issues };
}

/**
 * Transition queued tasks to running up to the concurrency limit,
 * highest-priority (visible viewport / near playhead) first.
 */
export function startReadyRegenTasks(state) {
  assertQueueState(state);
  const next = cloneState(state);
  const issues = [];
  const startedKeys = [];
  const startedTasks = [];
  const runningCount = next.tasks.filter((task) => task.state === 'running').length;
  const slots = next.concurrency - runningCount;

  if (slots > 0) {
    const queued = next.tasks.filter((task) => task.state === 'queued');
    const prioritized = prioritizeRegenTasks(queued, {
      viewport: next.viewport,
      playheadSec: next.playheadSec,
    });
    for (const candidate of prioritized.slice(0, slots)) {
      const task = next.tasks.find((item) => item.key === candidate.key);
      if (task.attempts >= task.maxAttempts) {
        task.state = 'failed';
        task.error = { message: 'retry limit reached before start', code: 'MAX_ATTEMPTS' };
        issues.push({
          code: ISSUE_CODES.TASK_EXHAUSTED,
          severity: 'warning',
          key: task.key,
          message: 'task reached maxAttempts before start',
        });
        continue;
      }
      task.state = 'running';
      task.attempts += 1;
      task.error = null;
      startedKeys.push(task.key);
      startedTasks.push({ key: task.key, attempt: task.attempts, priority: { ...candidate.priority } });
    }
  }

  return { state: next, startedKeys, startedTasks, issues };
}

export function completeRegenTask(state, key) {
  assertQueueState(state);
  const next = cloneState(state);
  const issues = [];
  const task = next.tasks.find((item) => item.key === key);
  if (!task) {
    issues.push({ code: ISSUE_CODES.TASK_NOT_FOUND, severity: 'error', key, message: 'task not found' });
    return { state: next, completedKey: null, issues };
  }
  if (task.state !== 'running') {
    issues.push({
      code: ISSUE_CODES.TASK_NOT_RUNNING,
      severity: 'error',
      key,
      message: `task is in state ${task.state}, expected running`,
    });
    return { state: next, completedKey: null, issues };
  }
  task.state = 'succeeded';
  task.error = null;
  return { state: next, completedKey: key, issues };
}

function normalizeTaskError(error) {
  if (error == null) return { message: 'UNKNOWN_ERROR', code: 'UNKNOWN_ERROR' };
  if (typeof error === 'string') return { message: error, code: null };
  if (error instanceof Error) {
    return {
      message: error.message || error.name || 'UNKNOWN_ERROR',
      code: typeof error.code === 'string' ? error.code : null,
    };
  }
  if (typeof error === 'object') {
    const message = typeof error.message === 'string' && error.message.length > 0
      ? error.message
      : 'UNKNOWN_ERROR';
    const code = typeof error.code === 'string' ? error.code : null;
    return { message, code };
  }
  return { message: String(error), code: null };
}

export function failRegenTask(state, key, error) {
  assertQueueState(state);
  const next = cloneState(state);
  const issues = [];
  const task = next.tasks.find((item) => item.key === key);
  if (!task) {
    issues.push({ code: ISSUE_CODES.TASK_NOT_FOUND, severity: 'error', key, message: 'task not found' });
    return { state: next, failedKey: null, canRetry: false, issues };
  }
  if (task.state !== 'running') {
    issues.push({
      code: ISSUE_CODES.TASK_NOT_RUNNING,
      severity: 'error',
      key,
      message: `task is in state ${task.state}, expected running`,
    });
    return { state: next, failedKey: null, canRetry: false, issues };
  }
  task.state = 'failed';
  task.error = normalizeTaskError(error);
  const canRetry = task.attempts < task.maxAttempts;
  return { state: next, failedKey: key, canRetry, issues };
}

function normalizeKeyList(keys) {
  if (keys === undefined || keys === null) return null;
  if (typeof keys === 'string') return [keys];
  if (!Array.isArray(keys) || keys.some((key) => typeof key !== 'string')) {
    throw new TypeError('keys must be a string or an array of strings');
  }
  return keys;
}

/**
 * Move failed tasks back to queued while attempts remain.
 * If options.keys is omitted, retries all failed tasks.
 */
export function retryFailedRegenTasks(state, options = {}) {
  assertQueueState(state);
  const next = cloneState(state);
  const issues = [];
  const retriedKeys = [];
  const exhaustedKeys = [];
  const skippedKeys = [];
  const keyList = normalizeKeyList(options.keys);
  const keySet = keyList ? new Set(keyList) : null;

  if (keySet) {
    for (const key of keySet) {
      if (!next.tasks.some((task) => task.key === key)) {
        issues.push({ code: ISSUE_CODES.TASK_NOT_FOUND, severity: 'warning', key, message: 'task not found' });
      }
    }
  }

  for (const task of next.tasks) {
    if (keySet && !keySet.has(task.key)) continue;
    if (task.state !== 'failed') {
      if (keySet) skippedKeys.push(task.key);
      continue;
    }
    if (task.attempts >= task.maxAttempts) {
      exhaustedKeys.push(task.key);
      issues.push({
        code: ISSUE_CODES.TASK_EXHAUSTED,
        severity: 'warning',
        key: task.key,
        message: `task exhausted ${task.maxAttempts} attempts`,
      });
      continue;
    }
    task.state = 'queued';
    task.error = null;
    retriedKeys.push(task.key);
  }

  return { state: next, retriedKeys, exhaustedKeys, skippedKeys, issues };
}

/**
 * Cancel queued/running tasks. If options.keys is omitted, cancels all active tasks.
 */
export function cancelRegenTasks(state, options = {}) {
  assertQueueState(state);
  const next = cloneState(state);
  const issues = [];
  const canceledKeys = [];
  const keyList = normalizeKeyList(options.keys);
  const keySet = keyList ? new Set(keyList) : null;

  if (keySet) {
    for (const key of keySet) {
      if (!next.tasks.some((task) => task.key === key)) {
        issues.push({ code: ISSUE_CODES.TASK_NOT_FOUND, severity: 'warning', key, message: 'task not found' });
      }
    }
  }

  for (const task of next.tasks) {
    if (keySet && !keySet.has(task.key)) continue;
    if (task.state === 'queued' || task.state === 'running') {
      task.state = 'canceled';
      task.error = null;
      canceledKeys.push(task.key);
    } else if (keySet) {
      issues.push({
        code: ISSUE_CODES.TASK_NOT_CANCELABLE,
        severity: 'warning',
        key: task.key,
        message: `task in state ${task.state} cannot be canceled`,
      });
    }
  }

  return { state: next, canceledKeys, issues };
}

export function cancelRegenTask(state, key) {
  return cancelRegenTasks(state, { keys: [key] });
}

export function setRegenViewport(state, { viewport, playheadSec } = {}) {
  assertQueueState(state);
  const next = cloneState(state);
  const issues = [];
  let nextViewport = next.viewport;
  let nextPlayhead = next.playheadSec;
  try {
    if (viewport !== undefined) nextViewport = normalizeViewport(viewport);
    if (playheadSec !== undefined) nextPlayhead = assertNonNegativeNumber('playheadSec', playheadSec);
  } catch (error) {
    issues.push({ code: ISSUE_CODES.INVALID_VIEWPORT, severity: 'error', message: error.message });
    return { state: next, issues };
  }
  next.viewport = { startSec: nextViewport.startSec, endSec: nextViewport.endSec };
  next.playheadSec = nextPlayhead;
  return { state: next, issues };
}

export function getRegenQueueSnapshot(state) {
  assertQueueState(state);
  const queued = prioritizeRegenTasks(
    state.tasks.filter((task) => task.state === 'queued'),
    { viewport: state.viewport, playheadSec: state.playheadSec },
  );
  const counts = { queued: 0, running: 0, succeeded: 0, failed: 0, canceled: 0, total: state.tasks.length };
  for (const task of state.tasks) counts[task.state] += 1;
  return {
    version: state.version,
    concurrency: state.concurrency,
    maxAttempts: state.maxAttempts,
    viewport: { startSec: state.viewport.startSec, endSec: state.viewport.endSec },
    playheadSec: state.playheadSec,
    counts,
    activeKeys: state.tasks.filter((task) => task.state === 'running').map((task) => task.key),
    queuedKeys: queued.map((task) => task.key),
    queued: queued.map((task) => ({
      key: task.key,
      kind: task.kind,
      range: { startSec: task.range.startSec, endSec: task.range.endSec },
      resolutionTier: task.resolutionTier,
      attempts: task.attempts,
      maxAttempts: task.maxAttempts,
      priority: { ...task.priority },
    })),
    failed: state.tasks
      .filter((task) => task.state === 'failed')
      .map((task) => ({
        key: task.key,
        attempts: task.attempts,
        maxAttempts: task.maxAttempts,
        error: task.error ? { ...task.error } : null,
        canRetry: task.attempts < task.maxAttempts,
      })),
    tasks: state.tasks.map(cloneTask),
  };
}

// ---------------------------------------------------------------------------
// Recipe / AI API entry points
// ---------------------------------------------------------------------------

/**
 * Dispatch one recipe action against queue state.
 * Actions: enqueue | start | complete | fail | retry | cancel | setViewport.
 */
export function applyRegenAction(state, action) {
  assertQueueState(state);
  if (action === null || typeof action !== 'object' || Array.isArray(action)) {
    return {
      state: cloneState(state),
      type: null,
      ok: false,
      issues: [{ code: ISSUE_CODES.INVALID_ACTION, severity: 'error', message: 'action must be an object' }],
      detail: {},
    };
  }
  const type = action.type;
  let result;
  switch (type) {
    case 'enqueue':
      result = enqueueRegenTasks(state, action.requests ?? [], action.options ?? {});
      break;
    case 'start':
      result = startReadyRegenTasks(state);
      break;
    case 'complete':
      result = completeRegenTask(state, action.key);
      break;
    case 'fail':
      result = failRegenTask(state, action.key, action.error);
      break;
    case 'retry':
      result = retryFailedRegenTasks(state, { keys: action.keys });
      break;
    case 'cancel': {
      const keys = action.keys !== undefined
        ? action.keys
        : action.key !== undefined ? [action.key] : undefined;
      result = cancelRegenTasks(state, { keys });
      break;
    }
    case 'setViewport':
      result = setRegenViewport(state, { viewport: action.viewport, playheadSec: action.playheadSec });
      break;
    default:
      return {
        state: cloneState(state),
        type: typeof type === 'string' ? type : null,
        ok: false,
        issues: [{
          code: ISSUE_CODES.UNKNOWN_ACTION,
          severity: 'error',
          message: `unknown action type: ${String(type)}`,
        }],
        detail: {},
      };
  }
  const { state: nextState, issues, ...detail } = result;
  return {
    state: nextState,
    type,
    ok: issues.every((issue) => issue.severity !== 'error'),
    issues,
    detail,
  };
}

/**
 * One-call pure recipe: evaluate cache invalidation, dedupe requests, and
 * enqueue regeneration tasks ordered by viewport priority.
 */
export function planCacheRegen(input = {}) {
  assertObject(input, 'planCacheRegen input');
  const {
    requests = [],
    cachedEntries = [],
    adapter = MAC_PATH_ADAPTER,
    concurrency,
    maxAttempts,
    viewport,
    playheadSec,
    existingState,
  } = input;

  const invalidation = detectCacheInvalidation({ requests, cachedEntries, adapter });
  let issues = [...invalidation.issues];
  let state;

  if (existingState !== undefined) {
    assertQueueState(existingState);
    state = cloneState(existingState);
    if (viewport !== undefined || playheadSec !== undefined) {
      const viewportResult = setRegenViewport(state, { viewport, playheadSec });
      state = viewportResult.state;
      issues = issues.concat(viewportResult.issues);
    }
  } else {
    state = createRegenQueueState({ concurrency, maxAttempts, viewport, playheadSec });
  }

  const enqueued = enqueueRegenTasks(state, invalidation.regenRequests, { adapter });
  state = enqueued.state;
  issues = issues.concat(enqueued.issues);
  const snapshot = getRegenQueueSnapshot(state);

  return {
    ok: issues.every((issue) => issue.severity !== 'error'),
    invalidation,
    state,
    addedKeys: enqueued.addedKeys,
    duplicateKeys: enqueued.duplicateKeys,
    requeuedKeys: enqueued.requeuedKeys,
    queueOrder: snapshot.queuedKeys,
    snapshot,
    issues,
  };
}

// ---------------------------------------------------------------------------
// State serialization
// ---------------------------------------------------------------------------

function canonicalizeTaskError(error) {
  if (error === null || error === undefined) return null;
  assertObject(error, 'task.error');
  assertKnownKeys(error, ERROR_KEYS, 'task.error');
  if (typeof error.message !== 'string' || error.message.length === 0) {
    throw new TypeError('task.error.message must be a non-empty string');
  }
  if (error.code !== null && typeof error.code !== 'string') {
    throw new TypeError('task.error.code must be a string or null');
  }
  return { message: error.message, code: error.code ?? null };
}

function canonicalizeTask(task, index, stateMaxAttempts) {
  const label = `task[${index}]`;
  assertObject(task, label);
  assertKnownKeys(task, TASK_KEYS, label);

  const parsed = parseCacheKey(task.key);
  if (!CACHE_KINDS.includes(task.kind) || task.kind !== parsed.kind) {
    throw new RangeError(`${label}.kind does not match cache key`);
  }
  if (typeof task.sourcePath !== 'string' || task.sourcePath !== parsed.sourcePath) {
    throw new RangeError(`${label}.sourcePath does not match cache key`);
  }
  if (task.mtimeMs !== parsed.mtimeMs) throw new RangeError(`${label}.mtimeMs does not match cache key`);
  if (task.sizeBytes !== parsed.sizeBytes) throw new RangeError(`${label}.sizeBytes does not match cache key`);
  if (task.resolutionTier !== parsed.resolutionTier) {
    throw new RangeError(`${label}.resolutionTier does not match cache key`);
  }
  const range = normalizeRange(task.range, `${label}.range`);
  if (range.startSec !== parsed.range.startSec || range.endSec !== parsed.range.endSec) {
    throw new RangeError(`${label}.range does not match cache key`);
  }
  if (!TASK_STATES.includes(task.state)) {
    throw new RangeError(`${label}.state is invalid: ${String(task.state)}`);
  }
  const maxAttempts = assertIntegerInRange(`${label}.maxAttempts`, task.maxAttempts, 1, 10);
  if (maxAttempts !== stateMaxAttempts) {
    throw new RangeError(`${label}.maxAttempts must equal state.maxAttempts`);
  }
  if (!Number.isInteger(task.attempts) || task.attempts < 0 || task.attempts > maxAttempts) {
    throw new RangeError(`${label}.attempts must be an integer within [0, ${maxAttempts}]`);
  }
  if ((task.state === 'running' || task.state === 'succeeded') && task.attempts < 1) {
    throw new RangeError(`${label}.attempts must be >= 1 for ${task.state} state`);
  }
  const error = canonicalizeTaskError(task.error);
  if (task.state === 'failed' && error === null) {
    throw new RangeError(`${label}.error is required for failed state`);
  }
  const seq = assertIntegerInRange(`${label}.seq`, task.seq, 1, Number.MAX_SAFE_INTEGER);
  return {
    key: task.key,
    kind: task.kind,
    sourcePath: task.sourcePath,
    mtimeMs: task.mtimeMs,
    sizeBytes: task.sizeBytes,
    range: { startSec: range.startSec, endSec: range.endSec },
    resolutionTier: task.resolutionTier,
    state: task.state,
    attempts: task.attempts,
    maxAttempts,
    error,
    seq,
  };
}

function canonicalizeState(state) {
  assertObject(state, 'queue state');
  assertKnownKeys(state, STATE_KEYS, 'queue state');
  if (state.version !== CACHE_REGEN_VERSION) {
    throw new RangeError(`unsupported queue state version: ${String(state.version)}`);
  }
  const concurrency = assertIntegerInRange('concurrency', state.concurrency, 1, 16);
  const maxAttempts = assertIntegerInRange('maxAttempts', state.maxAttempts, 1, 10);
  const viewport = normalizeViewport(state.viewport);
  const playheadSec = assertNonNegativeNumber('playheadSec', state.playheadSec);
  const nextSeq = assertIntegerInRange('nextSeq', state.nextSeq, 1, Number.MAX_SAFE_INTEGER);
  if (!Array.isArray(state.tasks)) throw new TypeError('state.tasks must be an array');
  const seenKeys = new Set();
  const seenSeqs = new Set();
  let maxSeq = 0;
  const tasks = state.tasks.map((task, index) => {
    const canonical = canonicalizeTask(task, index, maxAttempts);
    if (seenKeys.has(canonical.key)) throw new RangeError(`duplicate task key: ${canonical.key}`);
    if (seenSeqs.has(canonical.seq)) throw new RangeError(`duplicate task seq: ${canonical.seq}`);
    seenKeys.add(canonical.key);
    seenSeqs.add(canonical.seq);
    if (canonical.seq > maxSeq) maxSeq = canonical.seq;
    return canonical;
  });
  if (nextSeq <= maxSeq) throw new RangeError('nextSeq must be greater than every task seq');
  return {
    version: CACHE_REGEN_VERSION,
    concurrency,
    maxAttempts,
    viewport: { startSec: viewport.startSec, endSec: viewport.endSec },
    playheadSec,
    nextSeq,
    tasks,
  };
}

export function serializeRegenState(state) {
  return JSON.stringify(canonicalizeState(state));
}

export function deserializeRegenState(json) {
  if (typeof json !== 'string') throw new TypeError('serialized state must be a string');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new SyntaxError(`invalid state JSON: ${error.message}`);
  }
  return canonicalizeState(parsed);
}
