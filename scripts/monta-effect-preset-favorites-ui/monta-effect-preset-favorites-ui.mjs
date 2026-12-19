// DOM-independent preset favorites / usage-frequency / category-filter module.
// No browser, storage, or network access: safe to call from UI, API, or AI recipes.

export const STATE_VERSION = 1;
export const SORT_MODES = Object.freeze(['default', 'favorites', 'frequency', 'name', 'category']);

export class PresetCatalogError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PresetCatalogError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new PresetCatalogError(code, message);
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizePresets(presets) {
  if (!Array.isArray(presets)) fail('INVALID_PRESETS', 'presets must be an array');
  const seen = new Set();
  return presets.map((raw, index) => {
    if (!raw || typeof raw !== 'object') fail('INVALID_PRESET', `preset[${index}] must be an object`);
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!id) fail('INVALID_PRESET', `preset[${index}].id must be a non-empty string`);
    if (seen.has(id)) fail('DUPLICATE_PRESET_ID', `duplicate preset id: ${id}`);
    seen.add(id);
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id;
    const category = typeof raw.category === 'string' && raw.category.trim() ? raw.category.trim() : 'uncategorized';
    const kind = raw.kind === 'transition' ? 'transition' : 'effect';
    return Object.freeze({ ...raw, id, name, category, kind });
  });
}

export function normalizeState(input = {}, knownIds = null) {
  const src = input && typeof input === 'object' ? input : {};
  const allowed = knownIds ? new Set(knownIds) : null;
  const favorites = new Set();
  for (const id of Array.isArray(src.favorites) ? src.favorites : []) {
    if (typeof id === 'string' && (!allowed || allowed.has(id))) favorites.add(id);
  }
  const usage = {};
  const rawUsage = src.usage && typeof src.usage === 'object' ? src.usage : {};
  for (const [id, value] of Object.entries(rawUsage)) {
    if (allowed && !allowed.has(id)) continue;
    const count = Number(value);
    if (!Number.isFinite(count) || count < 1) continue;
    usage[id] = Math.floor(count);
  }
  return { version: STATE_VERSION, favorites: [...favorites], usage };
}

export function parseState(json, knownIds = null) {
  if (typeof json !== 'string') fail('INVALID_STATE', 'state must be a JSON string');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    fail('INVALID_STATE', 'state is not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail('INVALID_STATE', 'state must be a JSON object');
  }
  return normalizeState(parsed, knownIds);
}

export function createPresetCatalog(presets, options = {}) {
  const items = normalizePresets(presets);
  const byId = new Map(items.map((preset) => [preset.id, preset]));
  const ids = items.map((preset) => preset.id);
  const initial = typeof options.state === 'string' ? parseState(options.state, ids) : options.state;
  let state = normalizeState(initial, ids);

  function requireId(id) {
    if (typeof id !== 'string' || !byId.has(id)) fail('UNKNOWN_PRESET_ID', `unknown preset id: ${id}`);
    return id;
  }

  function isFavorite(id) {
    return state.favorites.includes(id);
  }

  function setFavorite(id, value) {
    requireId(id);
    const next = new Set(state.favorites);
    if (value) next.add(id);
    else next.delete(id);
    state.favorites = [...next];
    return value === true;
  }

  function toggleFavorite(id) {
    requireId(id);
    return setFavorite(id, !isFavorite(id));
  }

  function recordUse(id, count = 1) {
    requireId(id);
    const n = Number(count);
    if (!Number.isInteger(n) || n < 1) fail('INVALID_COUNT', 'count must be a positive integer');
    state.usage[id] = (state.usage[id] || 0) + n;
    return state.usage[id];
  }

  function usageOf(id) {
    return state.usage[id] || 0;
  }

  function snapshot() {
    return {
      version: STATE_VERSION,
      favorites: [...state.favorites],
      usage: { ...state.usage },
    };
  }

  function serialize() {
    return JSON.stringify(snapshot());
  }

  function query(queryOptions = {}) {
    const {
      kind = null,
      category = null,
      q = '',
      favoritesOnly = false,
      sort = 'default',
      reverse = false,
    } = queryOptions;
    if (!SORT_MODES.includes(sort)) fail('INVALID_SORT', `unknown sort mode: ${sort}`);
    const needle = typeof q === 'string' ? q.trim().toLowerCase() : '';
    const filtered = items.filter((preset) => {
      if (kind && preset.kind !== kind) return false;
      if (category && category !== 'all' && category !== '*' && preset.category !== category) return false;
      if (favoritesOnly && !isFavorite(preset.id)) return false;
      if (needle && !preset.name.toLowerCase().includes(needle)) return false;
      return true;
    });
    const cmp = {
      default: () => 0,
      name: (a, b) => compareText(a.name, b.name) || compareText(a.id, b.id),
      category: (a, b) => compareText(a.category, b.category) || compareText(a.name, b.name) || compareText(a.id, b.id),
      frequency: (a, b) =>
        usageOf(b.id) - usageOf(a.id) || Number(isFavorite(b.id)) - Number(isFavorite(a.id)) ||
        compareText(a.name, b.name) || compareText(a.id, b.id),
      favorites: (a, b) =>
        Number(isFavorite(b.id)) - Number(isFavorite(a.id)) || usageOf(b.id) - usageOf(a.id) ||
        compareText(a.name, b.name) || compareText(a.id, b.id),
    }[sort];
    const sorted = filtered.sort(cmp);
    return reverse ? sorted.reverse() : sorted;
  }

  function applyRecipe(recipe) {
    const actions = Array.isArray(recipe) ? recipe : recipe && recipe.actions;
    if (!Array.isArray(actions)) fail('INVALID_RECIPE', 'recipe must be an array or { actions: [] }');
    for (const action of actions) {
      if (!action || typeof action !== 'object') fail('INVALID_RECIPE', 'action must be an object');
      if (action.type === 'favorite.toggle') toggleFavorite(action.id);
      else if (action.type === 'favorite.set') setFavorite(action.id, action.value === true);
      else if (action.type === 'usage.record') recordUse(action.id, action.count ?? 1);
      else fail('INVALID_RECIPE', `unknown action type: ${action.type}`);
    }
    return snapshot();
  }

  return {
    presets: Object.freeze([...items]),
    get: (id) => byId.get(id) || null,
    isFavorite,
    setFavorite,
    toggleFavorite,
    recordUse,
    usageOf,
    snapshot,
    serialize,
    query,
    applyRecipe,
  };
}
