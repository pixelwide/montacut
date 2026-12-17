// monta-font-favorites-ui.mjs
// DOM-free pure module for font favorites, recent-use LRU, search, and sorting.

export const MAX_RECENT_DEFAULT = 8;
export const STATE_VERSION = 1;

/** Trim and validate a font name. Empty/whitespace/non-string names are rejected. */
export function normalizeFontName(name) {
  if (typeof name !== 'string') {
    throw new TypeError('font name must be a string');
  }
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error('font name must not be empty');
  }
  return trimmed;
}

function normalizeMaxRecent(value) {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError('maxRecent must be a non-negative integer');
  }
  return value;
}

function uniqNames(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list ?? []) {
    const name = normalizeFontName(raw);
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

/** Create a normalized state object. */
export function createState(initial = {}) {
  const maxRecent = normalizeMaxRecent(initial.maxRecent ?? MAX_RECENT_DEFAULT);
  return {
    favorites: uniqNames(initial.favorites),
    recent: uniqNames(initial.recent).slice(0, maxRecent),
    maxRecent,
  };
}

export function isFavorite(state, name) {
  const normalized = normalizeFontName(name);
  return (state?.favorites ?? []).includes(normalized);
}

/** Toggle a font's favorite flag. Returns a new state (input is not mutated). */
export function toggleFavorite(state, name) {
  const normalized = normalizeFontName(name);
  const base = createState(state);
  const favorites = base.favorites.includes(normalized)
    ? base.favorites.filter((f) => f !== normalized)
    : [...base.favorites, normalized];
  return { ...base, favorites };
}

/** Record a font use in the recent LRU list (move-to-front, dedupe, capped). */
export function touchRecent(state, name) {
  const normalized = normalizeFontName(name);
  const base = createState(state);
  const recent = [normalized, ...base.recent.filter((f) => f !== normalized)].slice(
    0,
    base.maxRecent,
  );
  return { ...base, recent };
}

/** Partial, case-insensitive search by font name. */
export function searchFonts(fonts, query = '') {
  const q = typeof query === 'string' ? query.trim().toLowerCase() : '';
  const list = Array.isArray(fonts) ? fonts : [];
  if (!q) return [...list];
  return list.filter((font) => {
    const name = font && typeof font.name === 'string' ? font.name : '';
    return name.toLowerCase().includes(q);
  });
}

/** Sort fonts with favorites first; relative order is otherwise preserved (stable). */
export function sortFonts(fonts, state = {}) {
  const favSet = new Set(createState(state).favorites);
  const list = Array.isArray(fonts) ? fonts : [];
  const isFav = (font) =>
    favSet.has(typeof font?.name === 'string' ? font.name.trim() : '');
  return [...list.filter(isFav), ...list.filter((font) => !isFav(font))];
}

/** Search then sort: the view-ready list for a font picker. */
export function visibleFonts(fonts, state = {}, query = '') {
  return sortFonts(searchFonts(fonts, query), state);
}

/** Serialize state to a versioned JSON string for persistence. */
export function serializeState(state) {
  const base = createState(state);
  return JSON.stringify({
    version: STATE_VERSION,
    favorites: base.favorites,
    recent: base.recent,
    maxRecent: base.maxRecent,
  });
}

/** Parse a serialized state string back into a validated state object. */
export function deserializeState(json) {
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('invalid font favorites state: malformed JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('invalid font favorites state: expected object');
  }
  if (parsed.version !== STATE_VERSION) {
    throw new Error(`invalid font favorites state: unsupported version ${parsed.version}`);
  }
  if (!Array.isArray(parsed.favorites) || !Array.isArray(parsed.recent)) {
    throw new Error('invalid font favorites state: favorites/recent must be arrays');
  }
  return createState({
    favorites: parsed.favorites,
    recent: parsed.recent,
    maxRecent: parsed.maxRecent,
  });
}

/** Declarative recipes so AI/tooling can drive the module without DOM access. */
export const RECIPES = Object.freeze({
  toggleFavorite: (state, { name }) => toggleFavorite(state, name),
  recordUse: (state, { name }) => touchRecent(state, name),
  reset: (state) => createState({ maxRecent: state?.maxRecent }),
  listFonts: (state, { fonts, query }) => visibleFonts(fonts, state, query),
});

/** Run a recipe action by name. Returns the recipe result (state or list). */
export function applyRecipe(state, recipe) {
  if (!recipe || typeof recipe !== 'object' || typeof recipe.action !== 'string') {
    throw new Error('recipe must be an object with an action string');
  }
  const fn = RECIPES[recipe.action];
  if (!fn) throw new Error(`unknown recipe action: ${recipe.action}`);
  return fn(state, recipe);
}

/** Run a sequence of state recipes and return the final state. */
export function runRecipe(state, steps = []) {
  let current = createState(state);
  for (const step of steps) {
    if (step?.action === 'listFonts') {
      throw new Error('listFonts is not a state recipe');
    }
    current = applyRecipe(current, step);
  }
  return current;
}
