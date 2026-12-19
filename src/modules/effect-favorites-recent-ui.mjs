/**
 * Effect panel favorites / recent-use / favorites-only UI state module.
 *
 * Pure ESM, DOM-free and platform-free. Reuses the existing effect preset
 * favorites catalog (`monta-effect-preset-favorites-ui.mjs`) for favorites and
 * usage-state normalization, catalog validation, filtering and sorting. This
 * module only adds the panel UI state transitions: favorite toggle, recent-use
 * list (dedupe + cap + newest first), favorites-only filter and an icon-centric
 * view model. It never applies effects or renders anything.
 */

import {
  createPresetCatalog,
  normalizeState as normalizeCatalogState,
} from '../../scripts/monta-effect-preset-favorites-ui/monta-effect-preset-favorites-ui.mjs';

export const EFFECT_PANEL_STATE_VERSION = 1;
export const DEFAULT_RECENT_EFFECT_LIMIT = 8;
export const MAX_RECENT_EFFECT_LIMIT = 50;

export const EFFECT_PANEL_ICONS = Object.freeze({
  favorite: 'star',
  favoriteActive: 'star-filled',
  recent: 'clock',
  favoritesOnlyFilter: 'star-filter',
});

export class EffectPanelStateError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'EffectPanelStateError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new EffectPanelStateError(code, message);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function normalizeEffectId(value) {
  if (typeof value !== 'string') {
    fail('INVALID_EFFECT_ID', 'effect id must be a non-empty string');
  }
  const id = value.trim();
  if (!id) fail('INVALID_EFFECT_ID', 'effect id must be a non-empty string');
  return id;
}

function normalizeRecentLimit(value) {
  if (value === undefined || value === null) return DEFAULT_RECENT_EFFECT_LIMIT;
  if (!Number.isInteger(value) || value < 0 || value > MAX_RECENT_EFFECT_LIMIT) {
    fail(
      'INVALID_RECENT_LIMIT',
      `recentLimit must be an integer between 0 and ${MAX_RECENT_EFFECT_LIMIT}`,
    );
  }
  return value;
}

function normalizeIdList(input, limit = Infinity) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(input) ? input : []) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return Number.isFinite(limit) ? out.slice(0, limit) : out;
}

function sameList(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function freezeState(fields) {
  return Object.freeze({
    version: EFFECT_PANEL_STATE_VERSION,
    favorites: Object.freeze([...fields.favorites]),
    recent: Object.freeze([...fields.recent]),
    recentLimit: fields.recentLimit,
    favoritesOnly: fields.favoritesOnly === true,
    usage: Object.freeze({ ...fields.usage }),
  });
}

/**
 * Normalize any persisted/partial UI state into a frozen effect panel state.
 * Existing preset-catalog normalization handles favorites/usage; this adds
 * recent-list dedupe/cap and the favorites-only filter flag.
 */
export function createEffectPanelState(initial = {}) {
  const src = isPlainObject(initial) ? initial : {};
  const recentLimit = normalizeRecentLimit(src.recentLimit);
  const favorites = normalizeIdList(src.favorites);
  const catalogState = normalizeCatalogState({ favorites, usage: src.usage });
  const recent = normalizeIdList(src.recent, recentLimit);
  return freezeState({
    favorites: catalogState.favorites,
    recent,
    recentLimit,
    favoritesOnly: src.favoritesOnly === true,
    usage: catalogState.usage,
  });
}

export function isEffectFavorite(state, effectId) {
  const base = createEffectPanelState(state);
  const id = normalizeEffectId(effectId);
  return base.favorites.includes(id);
}

export function setEffectFavorite(state, effectId, value) {
  const base = createEffectPanelState(state);
  const id = normalizeEffectId(effectId);
  const want = value === true;
  const has = base.favorites.includes(id);
  if (has === want) return base;
  const favorites = want
    ? [...base.favorites, id]
    : base.favorites.filter((item) => item !== id);
  return freezeState({ ...base, favorites });
}

export function toggleEffectFavorite(state, effectId) {
  const base = createEffectPanelState(state);
  const id = normalizeEffectId(effectId);
  return setEffectFavorite(base, id, !base.favorites.includes(id));
}

/**
 * Record effect use: move id to the front, dedupe, and enforce recentLimit.
 * Newest use is always index 0. If nothing changes, the normalized state is
 * returned unchanged (recent order preserved).
 */
export function recordRecentEffect(state, effectId) {
  const base = createEffectPanelState(state);
  const id = normalizeEffectId(effectId);
  if (base.recentLimit === 0) return base;
  const next = [id, ...base.recent.filter((item) => item !== id)].slice(0, base.recentLimit);
  if (sameList(next, base.recent)) return base;
  return freezeState({ ...base, recent: next });
}

export function clearRecentEffects(state) {
  const base = createEffectPanelState(state);
  if (base.recent.length === 0) return base;
  return freezeState({ ...base, recent: [] });
}

export function setFavoritesOnlyFilter(state, value) {
  const base = createEffectPanelState(state);
  const want = value === true;
  if (base.favoritesOnly === want) return base;
  return freezeState({ ...base, favoritesOnly: want });
}

export function toggleFavoritesOnlyFilter(state) {
  const base = createEffectPanelState(state);
  return setFavoritesOnlyFilter(base, !base.favoritesOnly);
}

export function serializeEffectPanelState(state) {
  const base = createEffectPanelState(state);
  return JSON.stringify({
    version: base.version,
    favorites: [...base.favorites],
    recent: [...base.recent],
    recentLimit: base.recentLimit,
    favoritesOnly: base.favoritesOnly,
    usage: { ...base.usage },
  });
}

export function deserializeEffectPanelState(json) {
  if (typeof json !== 'string') fail('INVALID_STATE', 'state must be a JSON string');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    fail('INVALID_STATE', 'state is not valid JSON');
  }
  if (!isPlainObject(parsed)) fail('INVALID_STATE', 'state must be a JSON object');
  if (parsed.version !== EFFECT_PANEL_STATE_VERSION) {
    fail('UNSUPPORTED_STATE_VERSION', `unsupported state version: ${parsed.version}`);
  }
  return createEffectPanelState(parsed);
}

/**
 * Resolve the recent-use id list against the current effect catalog.
 * Unknown ids are reported in missingIds and omitted from items.
 */
export function resolveRecentEffects(state, effects = []) {
  const base = createEffectPanelState(state);
  const byId = new Map();
  for (const effect of Array.isArray(effects) ? effects : []) {
    if (!isPlainObject(effect) || typeof effect.id !== 'string') continue;
    const id = effect.id.trim();
    if (id && !byId.has(id)) byId.set(id, effect);
  }
  const items = [];
  const missingIds = [];
  for (const id of base.recent) {
    if (byId.has(id)) items.push(byId.get(id));
    else missingIds.push(id);
  }
  return Object.freeze({
    ids: Object.freeze([...base.recent]),
    items: Object.freeze(items),
    missingIds: Object.freeze(missingIds),
  });
}

/**
 * Query effect presets through the existing preset catalog, applying the UI
 * state's favorites-only filter. Search/category/kind/sort semantics stay in
 * the existing catalog module (no duplicate filter implementation).
 */
export function queryEffectPanelEffects(presets, state, queryOptions = {}) {
  const base = createEffectPanelState(state);
  const catalog = createPresetCatalog(presets, {
    state: { favorites: base.favorites, usage: base.usage },
  });
  const options = isPlainObject(queryOptions) ? queryOptions : {};
  return Object.freeze([...catalog.query({ ...options, favoritesOnly: base.favoritesOnly })]);
}

/**
 * Build the icon-centric panel view model.
 * - favoritesOnlyToggle: star icon toggle state for the "favorites only" filter
 * - recentSection: clock icon section with newest-first recent effects
 * - favoritesSection: star icon section with favorite effects
 * - visible: filtered/sorted effect list for the main grid
 */
export function buildEffectPanelView(presets, state, options = {}) {
  const base = createEffectPanelState(state);
  const visible = queryEffectPanelEffects(presets, base, options);
  const favoritePresets = queryEffectPanelEffects(
    presets,
    freezeState({ ...base, favoritesOnly: true }),
  );
  const recent = resolveRecentEffects(base, presets);
  const favoritesOnlyToggle = Object.freeze({
    active: base.favoritesOnly,
    icon: base.favoritesOnly ? EFFECT_PANEL_ICONS.favoriteActive : EFFECT_PANEL_ICONS.favorite,
    filterIcon: EFFECT_PANEL_ICONS.favoritesOnlyFilter,
    label: base.favoritesOnly ? '즐겨찾기만' : '전체 효과',
    ariaLabel: base.favoritesOnly ? '즐겨찾기만 보기 켜짐' : '즐겨찾기만 보기 꺼짐',
  });
  const recentSection = Object.freeze({
    icon: EFFECT_PANEL_ICONS.recent,
    label: '최근 사용',
    limit: base.recentLimit,
    count: recent.items.length,
    items: recent.items,
    missingIds: recent.missingIds,
  });
  const favoritesSection = Object.freeze({
    icon: EFFECT_PANEL_ICONS.favorite,
    label: '즐겨찾기',
    count: favoritePresets.length,
    items: favoritePresets,
  });
  return Object.freeze({
    favoritesOnly: base.favoritesOnly,
    favoritesOnlyToggle,
    recentSection,
    favoritesSection,
    visible,
    counts: Object.freeze({
      visible: visible.length,
      favorites: favoritePresets.length,
      recent: recent.items.length,
      recentMissing: recent.missingIds.length,
    }),
    isEmpty: visible.length === 0,
  });
}

/**
 * AI/API recipe dispatcher. Accepts an actions array or `{ actions: [...] }`.
 * Supported types: favorite.toggle, favorite.set, recent.record, recent.clear,
 * filter.favoritesOnly.set, filter.favoritesOnly.toggle.
 */
export function applyEffectPanelRecipe(state, recipe) {
  const actions = Array.isArray(recipe) ? recipe : recipe && recipe.actions;
  if (!Array.isArray(actions)) {
    fail('INVALID_RECIPE', 'recipe must be an array or { actions: [] }');
  }
  let current = createEffectPanelState(state);
  for (const action of actions) {
    if (!isPlainObject(action)) fail('INVALID_RECIPE', 'action must be an object');
    switch (action.type) {
      case 'favorite.toggle':
        current = toggleEffectFavorite(current, action.id);
        break;
      case 'favorite.set':
        current = setEffectFavorite(current, action.id, action.value === true);
        break;
      case 'recent.record':
        current = recordRecentEffect(current, action.id);
        break;
      case 'recent.clear':
        current = clearRecentEffects(current);
        break;
      case 'filter.favoritesOnly.set':
        current = setFavoritesOnlyFilter(current, action.value === true);
        break;
      case 'filter.favoritesOnly.toggle':
        current = toggleFavoritesOnlyFilter(current);
        break;
      default:
        fail('INVALID_RECIPE', `unknown action type: ${String(action.type)}`);
    }
  }
  return current;
}
