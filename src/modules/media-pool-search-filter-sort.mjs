/**
 * MontaCut media pool search / kind filter / sort module.
 *
 * Pure ESM, no DOM, no I/O, no platform APIs.
 * Safe to call from UI handlers, API routes, and AI recipes.
 * All functions return new objects/arrays and never mutate their inputs.
 *
 * Canonical media item fields (aliases are tolerated by readers):
 *   {
 *     id?: string | number,
 *     name: string,                                  // searchable display name
 *     kind: 'video'|'audio'|'image'|'subtitle',
 *     durationMs?: number,                           // length (fallback: duration / durationSeconds / length)
 *     sizeBytes?: number,                            // file size (fallback: size / bytes / fileSize)
 *     addedAt?: number | string,                     // import order/time (fallback: added / importedAt / ...)
 *     used?: boolean,                                // timeline usage
 *   }
 */

export const MEDIA_POOL_KINDS = Object.freeze(['video', 'audio', 'image', 'subtitle']);
export const MEDIA_POOL_SORT_KEYS = Object.freeze(['name', 'addedAt', 'duration', 'size']);
export const MEDIA_POOL_SORT_DIRECTIONS = Object.freeze(['asc', 'desc']);
export const MEDIA_POOL_USAGE_FILTERS = Object.freeze(['all', 'used', 'unused']);
export const MEDIA_POOL_DEFAULT_STATE = Object.freeze({
  query: '',
  kinds: Object.freeze([]),
  usage: 'all',
  sortKey: 'name',
  sortDirection: 'asc',
});

const KIND_ALIASES = Object.freeze({
  video: 'video',
  movie: 'video',
  movies: 'video',
  audio: 'audio',
  music: 'audio',
  sound: 'audio',
  image: 'image',
  img: 'image',
  photo: 'image',
  picture: 'image',
  subtitle: 'subtitle',
  subtitles: 'subtitle',
  caption: 'subtitle',
  captions: 'subtitle',
  text: 'subtitle',
});

const SORT_KEY_ALIASES = Object.freeze({
  name: 'name',
  addedat: 'addedAt',
  added_at: 'addedAt',
  added: 'addedAt',
  importedat: 'addedAt',
  imported_at: 'addedAt',
  imported: 'addedAt',
  importorder: 'addedAt',
  import_order: 'addedAt',
  duration: 'duration',
  durationms: 'duration',
  duration_ms: 'duration',
  length: 'duration',
  size: 'size',
  filesize: 'size',
  file_size: 'size',
  sizebytes: 'size',
  size_bytes: 'size',
  bytes: 'size',
});

const NAME_COLLATOR = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fail(code, message) {
  const error = new Error(message || code);
  error.code = code;
  return error;
}

function normalizeQuery(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeKind(value) {
  if (typeof value !== 'string') return '';
  return KIND_ALIASES[value.trim().toLowerCase()] || '';
}

function normalizeKinds(value) {
  let raw = [];
  if (Array.isArray(value)) raw = value;
  else if (typeof value === 'string') raw = [value];
  const found = new Set();
  for (const entry of raw) {
    const kind = normalizeKind(entry);
    if (kind) found.add(kind);
  }
  return MEDIA_POOL_KINDS.filter((kind) => found.has(kind));
}

function normalizeUsage(value) {
  if (typeof value !== 'string') return 'all';
  const v = value.trim().toLowerCase();
  return v === 'used' || v === 'unused' ? v : 'all';
}

function normalizeSortKey(value) {
  if (typeof value !== 'string') return 'name';
  return SORT_KEY_ALIASES[value.trim().toLowerCase()] || 'name';
}

function normalizeSortDirection(value) {
  if (typeof value !== 'string') return 'asc';
  const v = value.trim().toLowerCase();
  if (v === 'desc' || v === 'descending') return 'desc';
  return 'asc';
}

function toFiniteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function toNonNegativeNumber(value) {
  const n = toFiniteNumber(value);
  return n > 0 ? n : 0;
}

function toTimestamp(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return 0;
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function baseName(value) {
  if (typeof value !== 'string') return '';
  const parts = value.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || '';
}

function readItemName(item) {
  if (!isPlainObject(item)) return '';
  const direct = item.name ?? item.filename;
  if (typeof direct === 'string') return direct;
  if (direct != null) return String(direct);
  return baseName(item.rel_path ?? item.relPath ?? item.path);
}

function readItemKind(item) {
  if (!isPlainObject(item)) return '';
  return normalizeKind(item.kind ?? item.media_kind ?? item.mediaKind ?? item.type);
}

function readItemDuration(item) {
  if (!isPlainObject(item)) return 0;
  return toNonNegativeNumber(
    item.durationMs ?? item.duration ?? item.durationSeconds ?? item.length,
  );
}

function readItemSize(item) {
  if (!isPlainObject(item)) return 0;
  return toNonNegativeNumber(item.sizeBytes ?? item.size ?? item.bytes ?? item.fileSize);
}

function readItemAddedAt(item) {
  if (!isPlainObject(item)) return 0;
  return toTimestamp(
    item.addedAt ?? item.added_at ?? item.added ?? item.importedAt ?? item.imported_at
      ?? item.importedOrder ?? item.importOrder,
  );
}

function isItemUsed(item) {
  return isPlainObject(item) && item.used === true;
}

function statesEqual(a, b) {
  return (
    a.query === b.query &&
    a.usage === b.usage &&
    a.sortKey === b.sortKey &&
    a.sortDirection === b.sortDirection &&
    a.kinds.length === b.kinds.length &&
    a.kinds.every((kind, index) => kind === b.kinds[index])
  );
}

/** Normalize sort key/direction. Unknown values fall back to name/asc. */
export function normalizeMediaPoolSort(sortKey, sortDirection) {
  return {
    sortKey: normalizeSortKey(sortKey),
    sortDirection: normalizeSortDirection(sortDirection),
  };
}

/** Normalize a partial state object into a fresh canonical state. */
export function normalizeMediaPoolState(partial) {
  const src = isPlainObject(partial) ? partial : {};
  const rawKinds = src.kinds !== undefined ? src.kinds : src.kind;

  let rawSortKey = src.sortKey ?? src.key;
  let rawSortDirection = src.sortDirection ?? src.sortDir ?? src.direction;
  if (isPlainObject(src.sort)) {
    if (rawSortKey === undefined) rawSortKey = src.sort.sortKey ?? src.sort.key;
    if (rawSortDirection === undefined) {
      rawSortDirection = src.sort.sortDirection ?? src.sort.direction ?? src.sort.sortDir;
    }
  }

  const { sortKey, sortDirection } = normalizeMediaPoolSort(rawSortKey, rawSortDirection);
  return {
    query: normalizeQuery(src.query ?? src.search),
    kinds: normalizeKinds(rawKinds),
    usage: normalizeUsage(src.usage ?? src.used),
    sortKey,
    sortDirection,
  };
}

/** Alias for normalizeMediaPoolState, for callers that prefer create* naming. */
export function createMediaPoolState(partial) {
  return normalizeMediaPoolState(partial);
}

/** Set/trim the search query without mutating the previous state. */
export function setMediaPoolQuery(state, query) {
  const current = normalizeMediaPoolState(state);
  return normalizeMediaPoolState({ ...current, query });
}

/** Reset the search query to ''. */
export function clearMediaPoolQuery(state) {
  const current = normalizeMediaPoolState(state);
  return normalizeMediaPoolState({ ...current, query: '' });
}

/** Toggle one kind in the multi-select kind filter. Empty kinds means all. */
export function toggleMediaPoolKind(state, kind) {
  const current = normalizeMediaPoolState(state);
  const canonical = normalizeKind(kind);
  if (!canonical) {
    throw fail('INVALID_KIND', `unknown media kind: ${String(kind)}`);
  }
  const nextKinds = current.kinds.includes(canonical)
    ? current.kinds.filter((entry) => entry !== canonical)
    : [...current.kinds, canonical];
  return normalizeMediaPoolState({ ...current, kinds: nextKinds });
}

/** Set usage filter ('all' | 'used' | 'unused'); invalid values fall back to all. */
export function setMediaPoolUsage(state, usage) {
  const current = normalizeMediaPoolState(state);
  return normalizeMediaPoolState({ ...current, usage });
}

/**
 * Set sort key and optionally direction.
 * When direction is omitted the current direction is preserved.
 */
export function setMediaPoolSort(state, sortKey, sortDirection) {
  const current = normalizeMediaPoolState(state);
  const nextKey = normalizeSortKey(sortKey);
  const nextDirection =
    sortDirection === undefined
      ? current.sortDirection
      : normalizeSortDirection(sortDirection);
  return normalizeMediaPoolState({
    ...current,
    sortKey: nextKey,
    sortDirection: nextDirection,
  });
}

/** Flip asc/desc. */
export function toggleMediaPoolSortDirection(state) {
  const current = normalizeMediaPoolState(state);
  return normalizeMediaPoolState({
    ...current,
    sortDirection: current.sortDirection === 'asc' ? 'desc' : 'asc',
  });
}

/**
 * Apply one state transition and return { state, inverse, changed }.
 * Actions: setQuery, clearQuery, toggleKind, setKinds, clearKinds,
 *          setUsage, setSort, toggleSortDirection, reset, restore.
 */
export function applyMediaPoolAction(state, action) {
  const current = normalizeMediaPoolState(state);
  if (!isPlainObject(action) || typeof action.type !== 'string') {
    throw fail('INVALID_ACTION', 'action.type is required');
  }

  const done = (next, inverse) => {
    const normalized = normalizeMediaPoolState(next);
    return { state: normalized, inverse, changed: !statesEqual(current, normalized) };
  };

  switch (action.type) {
    case 'setQuery':
      return done(
        { ...current, query: action.query },
        { type: 'setQuery', query: current.query },
      );
    case 'clearQuery':
      return done(
        { ...current, query: '' },
        { type: 'setQuery', query: current.query },
      );
    case 'toggleKind': {
      const canonical = normalizeKind(action.kind);
      if (!canonical) {
        throw fail('INVALID_KIND', `unknown media kind: ${String(action.kind)}`);
      }
      const next = toggleMediaPoolKind(current, canonical);
      return done(next, { type: 'toggleKind', kind: canonical });
    }
    case 'setKinds':
      return done(
        { ...current, kinds: action.kinds },
        { type: 'setKinds', kinds: current.kinds },
      );
    case 'clearKinds':
      return done(
        { ...current, kinds: [] },
        { type: 'setKinds', kinds: current.kinds },
      );
    case 'setUsage':
      return done(
        { ...current, usage: action.usage },
        { type: 'setUsage', usage: current.usage },
      );
    case 'setSort': {
      const next = setMediaPoolSort(
        current,
        action.sortKey ?? action.key,
        action.sortDirection ?? action.direction,
      );
      return done(next, {
        type: 'setSort',
        sortKey: current.sortKey,
        sortDirection: current.sortDirection,
      });
    }
    case 'toggleSortDirection':
      return done(
        toggleMediaPoolSortDirection(current),
        { type: 'setSort', sortKey: current.sortKey, sortDirection: current.sortDirection },
      );
    case 'reset':
      return {
        state: normalizeMediaPoolState({}),
        inverse: { type: 'restore', state: current },
        changed: !statesEqual(current, normalizeMediaPoolState({})),
      };
    case 'restore': {
      const restored = normalizeMediaPoolState(action.state);
      return {
        state: restored,
        inverse: { type: 'restore', state: current },
        changed: !statesEqual(current, restored),
      };
    }
    default:
      throw fail('INVALID_ACTION', `unknown action type: ${action.type}`);
  }
}

/** Apply an inverse produced by applyMediaPoolAction. */
export function applyMediaPoolInverse(state, inverse) {
  return applyMediaPoolAction(state, inverse).state;
}

function matchesQuery(item, normalizedNeedle) {
  if (!normalizedNeedle) return true;
  return readItemName(item).toLowerCase().includes(normalizedNeedle);
}

function matchesFilters(item, state) {
  if (!isPlainObject(item)) return false;
  if (!matchesQuery(item, state.query.toLowerCase())) return false;
  if (state.kinds.length > 0 && !state.kinds.includes(readItemKind(item))) return false;
  if (state.usage === 'used' && !isItemUsed(item)) return false;
  if (state.usage === 'unused' && isItemUsed(item)) return false;
  return true;
}

/** Check whether one item passes search + kind + usage filters. */
export function matchesMediaPoolFilters(item, options = {}) {
  return matchesFilters(item, normalizeMediaPoolState(options));
}

/** Search items by name only (case-insensitive partial match, trimmed query). */
export function searchMediaPoolItems(items, query) {
  if (!Array.isArray(items)) return [];
  const state = normalizeMediaPoolState({ query });
  const needle = state.query.toLowerCase();
  return items.filter((item) => isPlainObject(item) && matchesQuery(item, needle));
}

/** Filter items by search + kind multi-filter + usage filter (no sorting). */
export function filterMediaPoolItems(items, options = {}) {
  if (!Array.isArray(items)) return [];
  const state = normalizeMediaPoolState(options);
  return items.filter((item) => matchesFilters(item, state));
}

function compareSortValues(a, b, sortKey) {
  if (sortKey === 'name') {
    return NAME_COLLATOR.compare(readItemName(a), readItemName(b));
  }
  let av = 0;
  let bv = 0;
  if (sortKey === 'duration') {
    av = readItemDuration(a);
    bv = readItemDuration(b);
  } else if (sortKey === 'size') {
    av = readItemSize(a);
    bv = readItemSize(b);
  } else {
    av = readItemAddedAt(a);
    bv = readItemAddedAt(b);
  }
  return av < bv ? -1 : av > bv ? 1 : 0;
}

/**
 * Sort a copy of the items. Ties keep the original input order (stable).
 * The first argument may be a state/options object or a sort key string.
 */
export function sortMediaPoolItems(items, sortKeyOrOptions = 'name', sortDirection = 'asc') {
  if (!Array.isArray(items)) return [];
  let sortKey;
  let direction;
  if (isPlainObject(sortKeyOrOptions)) {
    const parsed = normalizeMediaPoolState(sortKeyOrOptions);
    sortKey = parsed.sortKey;
    direction = parsed.sortDirection;
  } else {
    const parsed = normalizeMediaPoolSort(sortKeyOrOptions, sortDirection);
    sortKey = parsed.sortKey;
    direction = parsed.sortDirection;
  }

  const decorated = [];
  items.forEach((item, index) => {
    if (isPlainObject(item)) decorated.push({ item, index });
  });
  const sign = direction === 'desc' ? -1 : 1;
  decorated.sort((a, b) => {
    const cmp = compareSortValues(a.item, b.item, sortKey) * sign;
    return cmp !== 0 ? cmp : a.index - b.index;
  });
  return decorated.map((entry) => entry.item);
}

/** Combined search + kind/usage filter + sort. Returns a new array. */
export function queryMediaPoolItems(items, options = {}) {
  if (!Array.isArray(items)) return [];
  const state = normalizeMediaPoolState(options);
  const filtered = items.filter((item) => matchesFilters(item, state));
  return sortMediaPoolItems(filtered, state.sortKey, state.sortDirection);
}

/** Build a UI/AI-ready view model without mutating the input. */
export function buildMediaPoolQueryView(items, options = {}) {
  const state = normalizeMediaPoolState(options);
  const validItems = Array.isArray(items) ? items.filter(isPlainObject) : [];
  const visible = queryMediaPoolItems(validItems, state);
  return {
    state,
    items: visible,
    totalCount: validItems.length,
    visibleCount: visible.length,
    isEmpty: visible.length === 0,
    filtersActive: state.query !== '' || state.kinds.length > 0 || state.usage !== 'all',
  };
}

/** Serialize canonical state to a stable JSON string for project save. */
export function serializeMediaPoolState(state) {
  const normalized = normalizeMediaPoolState(state);
  return JSON.stringify({
    query: normalized.query,
    kinds: normalized.kinds,
    usage: normalized.usage,
    sortKey: normalized.sortKey,
    sortDirection: normalized.sortDirection,
  });
}

/** Restore serialized state. Malformed/empty input returns defaults. */
export function deserializeMediaPoolState(raw) {
  if (raw == null) return normalizeMediaPoolState({});
  let parsed = raw;
  if (typeof raw === 'string') {
    if (raw.trim() === '') return normalizeMediaPoolState({});
    try {
      parsed = JSON.parse(raw);
    } catch {
      return normalizeMediaPoolState({});
    }
  }
  return normalizeMediaPoolState(parsed);
}

/**
 * AI/API recipe runner.
 * recipe: { items?, state?, actions?, action? } -> { ok, state, items, view, inverses }
 * or { ok: false, error: { code, message } }.
 */
export function runMediaPoolRecipe(recipe) {
  try {
    if (!isPlainObject(recipe)) {
      throw fail('INVALID_RECIPE', 'recipe must be an object');
    }
    const items = Array.isArray(recipe.items) ? recipe.items : [];
    let state = normalizeMediaPoolState(recipe.state ?? recipe);

    let actions = [];
    if (recipe.actions !== undefined) {
      if (!Array.isArray(recipe.actions)) {
        throw fail('INVALID_RECIPE', 'actions must be an array');
      }
      actions = recipe.actions;
    } else if (recipe.action !== undefined) {
      actions = [recipe.action];
    }

    const inverses = [];
    for (const action of actions) {
      const result = applyMediaPoolAction(state, action);
      state = result.state;
      inverses.push(result.inverse);
    }

    const view = buildMediaPoolQueryView(items, state);
    return {
      ok: true,
      state,
      view,
      items: view.items,
      totalCount: view.totalCount,
      visibleCount: view.visibleCount,
      filtersActive: view.filtersActive,
      inverses,
    };
  } catch (error) {
    return {
      ok: false,
      error: {
        code: error && error.code ? error.code : 'INVALID_RECIPE',
        message: error && error.message ? error.message : String(error),
      },
    };
  }
}
