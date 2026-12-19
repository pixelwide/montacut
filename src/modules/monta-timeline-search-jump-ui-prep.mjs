// Pure timeline search & jump-command model for MontaCut (no DOM, Node, or platform APIs).
// Clip names, subtitle text, and marker labels all live in `label`; types stay behind ITEM_TYPES.
const TYPES = Object.freeze(['clip', 'subtitle', 'marker']);
const TYPE_SET = new Set(TYPES);
const OPERATION_TYPES = Object.freeze(['search', 'next', 'previous', 'jump', 'serialize', 'deserialize']);
const OP_SET = new Set(OPERATION_TYPES);
const DIRECTIONS = new Set(['next', 'previous', 'direct']);

const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;
const isTime = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

// Case-insensitive, whitespace-collapsed (NFKC) form used for both queries and labels.
export function normalizeQuery(query) {
  if (typeof query !== 'string') throw new TypeError('query: string required');
  return query.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function normalizeTypes(types) {
  if (types === undefined) return [...TYPES];
  if (!Array.isArray(types)) throw new TypeError('types: array of clip|subtitle|marker required');
  for (const t of types) if (!TYPE_SET.has(t)) throw new TypeError(`types: unknown type ${JSON.stringify(t)}`);
  return TYPES.filter((t) => types.includes(t));
}

function normalizeItem(raw, index = 0) {
  const label = `items[${index}]`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError(`${label}: object required`);
  if (!isNonEmptyString(raw.id)) throw new TypeError(`${label}.id: non-empty string required`);
  if (!TYPE_SET.has(raw.type)) throw new TypeError(`${label}.type: ${TYPES.join('|')} required`);
  if (!isNonEmptyString(raw.label)) throw new TypeError(`${label}.label: non-empty string required`);
  if (!isTime(raw.startMs)) throw new TypeError(`${label}.startMs: non-negative finite number required`);
  const endMs = raw.endMs === undefined ? raw.startMs : raw.endMs;
  if (!isTime(endMs) || endMs < raw.startMs) {
    throw new TypeError(`${label}.endMs: finite number >= startMs required`);
  }
  return { id: raw.id.trim(), type: raw.type, label: raw.label.trim(), startMs: raw.startMs, endMs };
}

function normalizeItems(items) {
  if (!Array.isArray(items)) throw new TypeError('items: array required');
  const seen = new Set();
  return items.map((raw, i) => {
    const item = normalizeItem(raw, i);
    if (seen.has(item.id)) throw new TypeError(`items[${i}].id: duplicate id ${JSON.stringify(item.id)}`);
    seen.add(item.id);
    return item;
  });
}

// Chronological order; equal startMs keeps the caller's original (stable) order.
function sortedByTime(items) {
  return items
    .map((item, order) => ({ item, order }))
    .sort((a, b) => a.item.startMs - b.item.startMs || a.order - b.order)
    .map((e) => e.item);
}

export function searchItems(items, { query = '', types } = {}) {
  const list = sortedByTime(normalizeItems(items));
  const needle = normalizeQuery(query);
  const allowed = normalizeTypes(types);
  const allowedSet = new Set(allowed);
  if (needle === '') return { query: needle, types: allowed, total: 0, results: [] };
  const results = list.filter(
    (item) => allowedSet.has(item.type) && normalizeQuery(item.label).includes(needle),
  );
  return { query: needle, types: allowed, total: results.length, results };
}

function buildCommand(item, { fromMs = 0, direction = 'direct', wrapped = false } = {}) {
  if (!isTime(fromMs)) throw new TypeError('currentMs: non-negative finite number required');
  if (!DIRECTIONS.has(direction)) throw new TypeError('direction: next|previous|direct required');
  return {
    action: 'timeline.jump',
    targetId: item.id,
    targetType: item.type,
    targetLabel: item.label,
    startMs: item.startMs,
    endMs: item.endMs,
    fromMs,
    direction,
    wrapped: Boolean(wrapped),
  };
}

function step(items, { query, types, currentMs, direction }) {
  if (!isTime(currentMs)) throw new TypeError('currentMs: non-negative finite number required');
  const { results } = searchItems(items, { query, types });
  if (results.length === 0) return null;
  if (direction === 'next') {
    // Strictly after currentMs; wrap to the first result when past the last one.
    const hit = results.find((item) => item.startMs > currentMs);
    if (hit) return buildCommand(hit, { fromMs: currentMs, direction, wrapped: false });
    return buildCommand(results[0], { fromMs: currentMs, direction, wrapped: true });
  }
  // Strictly before currentMs; wrap to the last result when before the first one.
  for (let i = results.length - 1; i >= 0; i -= 1) {
    if (results[i].startMs < currentMs) {
      return buildCommand(results[i], { fromMs: currentMs, direction, wrapped: false });
    }
  }
  return buildCommand(results[results.length - 1], { fromMs: currentMs, direction, wrapped: true });
}

export function findNext(items, { query = '', types, currentMs = 0 } = {}) {
  return step(items, { query, types, currentMs, direction: 'next' });
}

export function findPrevious(items, { query = '', types, currentMs = 0 } = {}) {
  return step(items, { query, types, currentMs, direction: 'previous' });
}

export function jumpToItem(items, { itemId, currentMs = 0 } = {}) {
  if (!isNonEmptyString(itemId)) throw new TypeError('itemId: non-empty string required');
  if (!isTime(currentMs)) throw new TypeError('currentMs: non-negative finite number required');
  const item = normalizeItems(items).find((e) => e.id === itemId.trim());
  if (!item) throw new TypeError(`itemId: not found ${JSON.stringify(itemId)}`);
  return buildCommand(item, { fromMs: currentMs, direction: 'direct', wrapped: false });
}

export function toJumpCommand(rawItem, options = {}) {
  return buildCommand(normalizeItem(rawItem), options && typeof options === 'object' ? options : {});
}

export function serializeItems(items) {
  return JSON.stringify(normalizeItems(items));
}

export function deserializeItems(json) {
  if (typeof json !== 'string') throw new TypeError('json: string required');
  let raw;
  try {
    raw = JSON.parse(json);
  } catch (err) {
    throw new TypeError(`json: invalid JSON (${err.message})`);
  }
  return normalizeItems(raw);
}

// AI API / recipe entry point: one declarative op maps to the same pure operations.
export function runSearchOperation(items, op) {
  if (!op || typeof op !== 'object' || !OP_SET.has(op.type)) {
    throw new TypeError(`op.type: ${OPERATION_TYPES.join('|')} required`);
  }
  switch (op.type) {
    case 'search':
      return searchItems(items, { query: op.query, types: op.types });
    case 'next':
      return findNext(items, { query: op.query, types: op.types, currentMs: op.currentMs });
    case 'previous':
      return findPrevious(items, { query: op.query, types: op.types, currentMs: op.currentMs });
    case 'jump':
      return jumpToItem(items, { itemId: op.itemId, currentMs: op.currentMs });
    case 'serialize':
      return serializeItems(items);
    case 'deserialize':
      return deserializeItems(op.json);
  }
}

export { TYPES as ITEM_TYPES, OPERATION_TYPES };
