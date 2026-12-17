// Pure media-pool sort/filter/search state module (no DOM, no I/O).
// Safe to drive from UI, API handlers, or AI recipes.

export const SORT_KEYS = Object.freeze(['name', 'duration', 'addedAt', 'used']);
export const SORT_DIRECTIONS = Object.freeze(['asc', 'desc']);
export const MEDIA_TYPES = Object.freeze(['video', 'audio', 'image', 'text']);
export const USAGE_FILTERS = Object.freeze(['all', 'used', 'unused']);

export const DEFAULT_FILTER_STATE = Object.freeze({
  query: '',
  type: 'all',
  usage: 'all',
  sortKey: 'name',
  sortDirection: 'asc',
});

const NAME_COLLATOR = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });

function pick(value, allowed, fallback) {
  return typeof value === 'string' && allowed.includes(value) ? value : fallback;
}

/** Normalize sort options. Unknown keys/directions fall back to name/asc. */
export function normalizeSort(sortKey, sortDirection) {
  const key = pick(sortKey, SORT_KEYS, DEFAULT_FILTER_STATE.sortKey);
  const direction = pick(sortDirection, SORT_DIRECTIONS, DEFAULT_FILTER_STATE.sortDirection);
  return { sortKey: key, sortDirection: direction };
}

/** Normalize a partial filter state; non-object input yields defaults. */
export function normalizeFilterState(partial) {
  const src = partial && typeof partial === 'object' && !Array.isArray(partial) ? partial : {};
  const { sortKey, sortDirection } = normalizeSort(src.sortKey, src.sortDirection);
  const query = typeof src.query === 'string' ? src.query : DEFAULT_FILTER_STATE.query;
  return {
    query,
    type: pick(src.type, ['all', ...MEDIA_TYPES], DEFAULT_FILTER_STATE.type),
    usage: pick(src.usage, USAGE_FILTERS, DEFAULT_FILTER_STATE.usage),
    sortKey,
    sortDirection,
  };
}

function toText(value) {
  return typeof value === 'string' ? value : '';
}

function toNumber(value) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function toTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function isUsed(item) {
  return item.used === true;
}

function sortValue(item, key) {
  switch (key) {
    case 'duration':
      return toNumber(item.duration);
    case 'addedAt':
      return toTimestamp(item.addedAt);
    case 'used':
      return isUsed(item) ? 1 : 0;
    case 'name':
    default:
      return toText(item.name);
  }
}

function compareNames(a, b) {
  return NAME_COLLATOR.compare(toText(a.name), toText(b.name));
}

function compareItems(a, b, key, direction) {
  let cmp = 0;
  if (key === 'name') {
    cmp = compareNames(a, b);
  } else {
    const av = sortValue(a, key);
    const bv = sortValue(b, key);
    cmp = av < bv ? -1 : av > bv ? 1 : 0;
  }
  if (cmp !== 0) return direction === 'desc' ? -cmp : cmp;
  // Stable tie-break: name ascending, then id ascending.
  const byName = compareNames(a, b);
  if (byName !== 0) return byName;
  const aid = toText(a.id);
  const bid = toText(b.id);
  return aid < bid ? -1 : aid > bid ? 1 : 0;
}

function matchesQuery(item, needle) {
  if (!needle) return true;
  return toText(item.name).toLowerCase().includes(needle);
}

function matchesType(item, type) {
  if (type === 'all') return true;
  return toText(item.type) === type;
}

function matchesUsage(item, usage) {
  if (usage === 'all') return true;
  const used = isUsed(item);
  return usage === 'used' ? used : !used;
}

/**
 * Filter and sort media items without mutating the input.
 * @param {Array<object>} items
 * @param {object} [options] filter state (query/type/usage/sortKey/sortDirection)
 * @returns {Array<object>}
 */
export function filterAndSortItems(items, options = {}) {
  if (!Array.isArray(items)) return [];
  const state = normalizeFilterState(options);
  const needle = state.query.trim().toLowerCase();
  const rows = items.filter(
    (item) =>
      item !== null &&
      typeof item === 'object' &&
      matchesQuery(item, needle) &&
      matchesType(item, state.type) &&
      matchesUsage(item, state.usage),
  );
  return rows.sort((a, b) => compareItems(a, b, state.sortKey, state.sortDirection));
}

/** Serialize normalized filter state to a stable JSON string. */
export function serializeFilterState(state) {
  const normalized = normalizeFilterState(state);
  return JSON.stringify({
    query: normalized.query,
    type: normalized.type,
    usage: normalized.usage,
    sortKey: normalized.sortKey,
    sortDirection: normalized.sortDirection,
  });
}

/** Parse serialized filter state; malformed input returns defaults. */
export function deserializeFilterState(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { ...DEFAULT_FILTER_STATE };
  }
  try {
    return normalizeFilterState(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_FILTER_STATE };
  }
}

/** Build a UI-ready view model: filtered/sorted items plus normalized state and counts. */
export function buildMediaPoolView(items, options = {}) {
  const state = normalizeFilterState(options);
  const visible = filterAndSortItems(items, state);
  const total = Array.isArray(items) ? items.length : 0;
  return { state, items: visible, total, visibleCount: visible.length, isEmpty: visible.length === 0 };
}
