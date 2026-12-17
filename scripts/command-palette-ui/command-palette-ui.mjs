// MontageCut command palette UI prep: pure catalog/search/selection/execution-plan module.
// No DOM dependencies. All states and catalogs are immutable; unchanged operations return the same object.

export const RISK_LEVELS = Object.freeze(['low', 'medium', 'high']);
export const STATE_VERSION = 1;
export const DEFAULT_PAGE_SIZE = 8;
export const DEFAULT_RECENT_LIMIT = 10;
export const MAX_PAGE_SIZE = 100;

const CATALOG_BRAND = new WeakSet();
const STATE_BRAND = new WeakSet();

const COMMAND_KEYS = new Set(['id', 'title', 'category', 'keywords', 'shortcut', 'requires', 'risk']);
const STATE_KEYS = new Set([
  'version', 'open', 'query', 'category', 'page', 'pageSize',
  'selectedId', 'favorites', 'recent', 'recentLimit', 'previous',
]);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function assertPlainObject(value, label) {
  if (!isPlainObject(value)) throw new TypeError(`${label} must be a plain object`);
}

function assertKnownKeys(obj, allowed, label) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) throw new TypeError(`${label} has unknown key: ${key}`);
  }
}

function normalizeStringArray(value, label, { optional = true } = {}) {
  if (value === undefined && optional) return [];
  if (!Array.isArray(value)) throw new TypeError(`${label} must be an array of strings`);
  const out = [];
  for (const item of value) {
    if (!isNonEmptyString(item)) throw new TypeError(`${label} must contain non-empty strings`);
    out.push(item);
  }
  return out;
}

function normalizeUniqueStringArray(value, label) {
  const arr = normalizeStringArray(value, label, { optional: false });
  if (new Set(arr).size !== arr.length) throw new TypeError(`${label} must not contain duplicates`);
  return arr;
}

function normalizeCommand(input) {
  assertPlainObject(input, 'command');
  assertKnownKeys(input, COMMAND_KEYS, 'command');
  if (!isNonEmptyString(input.id)) throw new TypeError('command.id must be a non-empty string');
  if (!isNonEmptyString(input.title)) throw new TypeError('command.title must be a non-empty string');
  if (!isNonEmptyString(input.category)) throw new TypeError('command.category must be a non-empty string');
  const keywords = normalizeStringArray(input.keywords, 'command.keywords').map((k) => k.trim());
  const requires = normalizeStringArray(input.requires, 'command.requires').map((k) => k.trim());
  const shortcut = input.shortcut === undefined ? '' : input.shortcut;
  if (typeof shortcut !== 'string') throw new TypeError('command.shortcut must be a string');
  const risk = input.risk === undefined ? 'low' : input.risk;
  if (!RISK_LEVELS.includes(risk)) throw new TypeError(`command.risk must be one of ${RISK_LEVELS.join(', ')}`);
  return Object.freeze({
    id: input.id,
    title: input.title,
    category: input.category,
    keywords: Object.freeze(keywords),
    shortcut,
    requires: Object.freeze(requires),
    risk,
  });
}

export function createCatalog(commands = []) {
  if (!Array.isArray(commands)) throw new TypeError('commands must be an array');
  const normalized = [];
  const seen = new Set();
  for (const raw of commands) {
    const cmd = normalizeCommand(raw);
    if (seen.has(cmd.id)) throw new Error(`duplicate command id: ${cmd.id}`);
    seen.add(cmd.id);
    normalized.push(cmd);
  }
  const catalog = Object.freeze({ commands: Object.freeze(normalized) });
  CATALOG_BRAND.add(catalog);
  return catalog;
}

function assertCatalog(catalog) {
  if (!CATALOG_BRAND.has(catalog)) throw new TypeError('invalid catalog: use createCatalog or catalogFromJSON');
}

function requireCommand(catalog, id) {
  if (!isNonEmptyString(id)) throw new TypeError('command id must be a non-empty string');
  const command = catalog.commands.find((c) => c.id === id);
  if (!command) throw new Error(`unknown command: ${id}`);
  return command;
}

export function catalogToJSON(catalog) {
  assertCatalog(catalog);
  return JSON.stringify(catalog.commands);
}

export function catalogFromJSON(json) {
  if (typeof json !== 'string') throw new TypeError('catalog JSON must be a string');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new Error(`invalid catalog JSON: ${err.message}`);
  }
  if (!Array.isArray(parsed)) throw new TypeError('catalog JSON must decode to an array');
  return createCatalog(parsed);
}

export function getCategories(catalog) {
  assertCatalog(catalog);
  return Object.freeze([...new Set(catalog.commands.map((c) => c.category))].sort());
}

function makeState(fields) {
  const state = Object.freeze({
    version: STATE_VERSION,
    open: fields.open,
    query: fields.query,
    category: fields.category,
    page: fields.page,
    pageSize: fields.pageSize,
    selectedId: fields.selectedId,
    favorites: Object.freeze([...fields.favorites]),
    recent: Object.freeze([...fields.recent]),
    recentLimit: fields.recentLimit,
    previous: fields.previous ? Object.freeze({ ...fields.previous }) : null,
  });
  STATE_BRAND.add(state);
  return state;
}

function assertState(state) {
  if (!STATE_BRAND.has(state)) throw new TypeError('invalid palette state');
}

function assertOpen(state) {
  if (!state.open) throw new Error('palette is not open');
}

export function createPaletteState(options = {}) {
  assertPlainObject(options, 'state options');
  assertKnownKeys(options, new Set(['pageSize', 'recentLimit', 'favorites', 'recent']), 'state options');
  const pageSize = options.pageSize === undefined ? DEFAULT_PAGE_SIZE : options.pageSize;
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    throw new TypeError(`pageSize must be an integer between 1 and ${MAX_PAGE_SIZE}`);
  }
  const recentLimit = options.recentLimit === undefined ? DEFAULT_RECENT_LIMIT : options.recentLimit;
  if (!Number.isInteger(recentLimit) || recentLimit < 1 || recentLimit > MAX_PAGE_SIZE) {
    throw new TypeError(`recentLimit must be an integer between 1 and ${MAX_PAGE_SIZE}`);
  }
  const favorites = options.favorites === undefined
    ? []
    : normalizeUniqueStringArray(options.favorites, 'favorites');
  const recent = options.recent === undefined
    ? []
    : normalizeUniqueStringArray(options.recent, 'recent');
  if (recent.length > recentLimit) throw new RangeError('recent exceeds recentLimit');
  return makeState({
    open: false,
    query: '',
    category: null,
    page: 0,
    pageSize,
    selectedId: null,
    favorites,
    recent,
    recentLimit,
    previous: null,
  });
}

export function paletteStateToJSON(state) {
  assertState(state);
  return JSON.stringify({
    version: state.version,
    open: state.open,
    query: state.query,
    category: state.category,
    page: state.page,
    pageSize: state.pageSize,
    selectedId: state.selectedId,
    favorites: state.favorites,
    recent: state.recent,
    recentLimit: state.recentLimit,
    previous: state.previous,
  });
}

const PREVIOUS_KEYS = new Set(['query', 'category', 'page', 'selectedId']);

function validatePrevious(prev) {
  if (prev === null) return null;
  assertPlainObject(prev, 'state.previous');
  assertKnownKeys(prev, PREVIOUS_KEYS, 'state.previous');
  if (typeof prev.query !== 'string') throw new TypeError('state.previous.query must be a string');
  if (prev.category !== null && !isNonEmptyString(prev.category)) {
    throw new TypeError('state.previous.category must be a non-empty string or null');
  }
  if (!Number.isInteger(prev.page) || prev.page < 0) throw new TypeError('state.previous.page must be a non-negative integer');
  if (prev.selectedId !== null && !isNonEmptyString(prev.selectedId)) {
    throw new TypeError('state.previous.selectedId must be a non-empty string or null');
  }
  return {
    query: prev.query,
    category: prev.category,
    page: prev.page,
    selectedId: prev.selectedId,
  };
}

export function paletteStateFromJSON(json, catalog = null) {
  if (typeof json !== 'string') throw new TypeError('state JSON must be a string');
  if (catalog !== null) assertCatalog(catalog);
  let raw;
  try {
    raw = JSON.parse(json);
  } catch (err) {
    throw new Error(`invalid state JSON: ${err.message}`);
  }
  assertPlainObject(raw, 'state');
  assertKnownKeys(raw, STATE_KEYS, 'state');
  if (raw.version !== STATE_VERSION) throw new TypeError(`unsupported state version: ${raw.version}`);
  if (typeof raw.open !== 'boolean') throw new TypeError('state.open must be a boolean');
  if (typeof raw.query !== 'string') throw new TypeError('state.query must be a string');
  if (raw.category !== null && !isNonEmptyString(raw.category)) {
    throw new TypeError('state.category must be a non-empty string or null');
  }
  if (!Number.isInteger(raw.page) || raw.page < 0) throw new TypeError('state.page must be a non-negative integer');
  if (!Number.isInteger(raw.pageSize) || raw.pageSize < 1 || raw.pageSize > MAX_PAGE_SIZE) {
    throw new TypeError(`state.pageSize must be an integer between 1 and ${MAX_PAGE_SIZE}`);
  }
  if (raw.selectedId !== null && !isNonEmptyString(raw.selectedId)) {
    throw new TypeError('state.selectedId must be a non-empty string or null');
  }
  if (!Number.isInteger(raw.recentLimit) || raw.recentLimit < 1 || raw.recentLimit > MAX_PAGE_SIZE) {
    throw new TypeError(`state.recentLimit must be an integer between 1 and ${MAX_PAGE_SIZE}`);
  }
  const favorites = normalizeUniqueStringArray(raw.favorites, 'state.favorites');
  const recent = normalizeUniqueStringArray(raw.recent, 'state.recent');
  if (recent.length > raw.recentLimit) throw new RangeError('state.recent exceeds state.recentLimit');
  const previous = validatePrevious(raw.previous);

  if (catalog !== null) {
    const known = new Set(catalog.commands.map((c) => c.id));
    for (const id of favorites) if (!known.has(id)) throw new Error(`unknown command in favorites: ${id}`);
    for (const id of recent) if (!known.has(id)) throw new Error(`unknown command in recent: ${id}`);
    if (raw.selectedId !== null && !known.has(raw.selectedId)) {
      throw new Error(`unknown command in selectedId: ${raw.selectedId}`);
    }
    if (previous && previous.selectedId !== null && !known.has(previous.selectedId)) {
      throw new Error(`unknown command in previous.selectedId: ${previous.selectedId}`);
    }
  }

  return makeState({
    open: raw.open,
    query: raw.query,
    category: raw.category,
    page: raw.page,
    pageSize: raw.pageSize,
    selectedId: raw.selectedId,
    favorites,
    recent,
    recentLimit: raw.recentLimit,
    previous,
  });
}

function normalizeQueryOptions(options = {}) {
  assertPlainObject(options, 'query options');
  const query = options.query === undefined ? '' : options.query;
  if (typeof query !== 'string') throw new TypeError('query must be a string');
  const category = options.category === undefined ? null : options.category;
  if (category !== null && !isNonEmptyString(category)) {
    throw new TypeError('category must be a non-empty string or null');
  }
  const recent = options.recent === undefined ? [] : normalizeStringArray(options.recent, 'recent', { optional: false });
  const favorites = options.favorites === undefined ? [] : normalizeStringArray(options.favorites, 'favorites', { optional: false });
  const page = options.page === undefined ? 0 : options.page;
  if (!Number.isInteger(page) || page < 0) throw new TypeError('page must be a non-negative integer');
  const pageSize = options.pageSize === undefined ? DEFAULT_PAGE_SIZE : options.pageSize;
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    throw new TypeError(`pageSize must be an integer between 1 and ${MAX_PAGE_SIZE}`);
  }
  return { query, category, recent, favorites, page, pageSize };
}

function searchAll(catalog, { query, category, recent, favorites }) {
  const q = query.trim().toLowerCase();
  const recentRank = new Map();
  for (let i = 0; i < recent.length; i += 1) {
    if (!recentRank.has(recent[i])) recentRank.set(recent[i], i);
  }
  const favRank = new Map();
  for (let i = 0; i < favorites.length; i += 1) {
    if (!favRank.has(favorites[i])) favRank.set(favorites[i], i);
  }
  const matched = [];
  catalog.commands.forEach((cmd, index) => {
    if (category !== null && cmd.category !== category) return;
    const titleLower = cmd.title.toLowerCase();
    const inTitle = q.length > 0 && titleLower.includes(q);
    if (q.length > 0) {
      const inKeywords = cmd.keywords.some((k) => k.toLowerCase().includes(q));
      if (!inTitle && !inKeywords) return;
    }
    matched.push({
      cmd,
      index,
      titleMatch: inTitle ? 0 : 1,
      recentRank: recentRank.has(cmd.id) ? recentRank.get(cmd.id) : Infinity,
      favoriteRank: favRank.has(cmd.id) ? favRank.get(cmd.id) : Infinity,
    });
  });
  matched.sort((a, b) => {
    if (a.recentRank !== b.recentRank) return a.recentRank < b.recentRank ? -1 : 1;
    if (a.titleMatch !== b.titleMatch) return a.titleMatch - b.titleMatch;
    if (a.favoriteRank !== b.favoriteRank) return a.favoriteRank < b.favoriteRank ? -1 : 1;
    return a.index - b.index;
  });
  return matched.map((m) => m.cmd);
}

export function queryCommands(catalog, options = {}) {
  assertCatalog(catalog);
  const opts = normalizeQueryOptions(options);
  const all = searchAll(catalog, opts);
  const total = all.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / opts.pageSize);
  const page = total === 0 ? 0 : Math.min(opts.page, totalPages - 1);
  const start = page * opts.pageSize;
  const items = Object.freeze(all.slice(start, start + opts.pageSize));
  return Object.freeze({
    items,
    total,
    page,
    pageSize: opts.pageSize,
    totalPages,
    hasNext: page < totalPages - 1,
    hasPrev: page > 0,
  });
}

function allForState(catalog, state) {
  return searchAll(catalog, {
    query: state.query,
    category: state.category,
    recent: state.recent,
    favorites: state.favorites,
  });
}

export function getPaletteView(state, catalog) {
  assertState(state);
  assertCatalog(catalog);
  const result = queryCommands(catalog, {
    query: state.query,
    category: state.category,
    recent: state.recent,
    favorites: state.favorites,
    page: state.page,
    pageSize: state.pageSize,
  });
  const selectedIndex = result.items.findIndex((c) => c.id === state.selectedId);
  const selectedCommand = selectedIndex >= 0 ? result.items[selectedIndex] : null;
  return Object.freeze({
    open: state.open,
    query: state.query,
    category: state.category,
    page: result.page,
    pageSize: result.pageSize,
    items: result.items,
    total: result.total,
    totalPages: result.totalPages,
    hasNext: result.hasNext,
    hasPrev: result.hasPrev,
    selectedId: state.selectedId,
    selectedIndex,
    selectedCommand,
    favorites: state.favorites,
    recent: state.recent,
    canConfirm: state.open && selectedCommand !== null,
  });
}

export function openPalette(state, catalog) {
  assertState(state);
  assertCatalog(catalog);
  if (state.open) return state;
  const previous = {
    query: state.query,
    category: state.category,
    page: state.page,
    selectedId: state.selectedId,
  };
  const base = {
    ...state,
    open: true,
    query: '',
    category: null,
    page: 0,
    selectedId: null,
    previous,
  };
  const all = allForState(catalog, base);
  return makeState({ ...base, selectedId: all.length > 0 ? all[0].id : null });
}

export function cancelPalette(state) {
  assertState(state);
  if (!state.open) return state;
  const prev = state.previous ?? { query: '', category: null, page: 0, selectedId: null };
  return makeState({
    ...state,
    open: false,
    query: prev.query,
    category: prev.category,
    page: prev.page,
    selectedId: prev.selectedId,
    previous: null,
  });
}

export function setQuery(state, catalog, query) {
  assertState(state);
  assertCatalog(catalog);
  assertOpen(state);
  if (typeof query !== 'string') throw new TypeError('query must be a string');
  if (state.query === query) return state;
  const base = { ...state, query, page: 0, selectedId: null };
  const all = allForState(catalog, base);
  return makeState({ ...base, selectedId: all.length > 0 ? all[0].id : null });
}

export function setCategory(state, catalog, category) {
  assertState(state);
  assertCatalog(catalog);
  assertOpen(state);
  if (category !== null && !isNonEmptyString(category)) {
    throw new TypeError('category must be a non-empty string or null');
  }
  if (state.category === category) return state;
  const base = { ...state, category, page: 0, selectedId: null };
  const all = allForState(catalog, base);
  return makeState({ ...base, selectedId: all.length > 0 ? all[0].id : null });
}

export function setPage(state, catalog, page) {
  assertState(state);
  assertCatalog(catalog);
  assertOpen(state);
  if (!Number.isInteger(page) || page < 0) throw new TypeError('page must be a non-negative integer');
  const all = allForState(catalog, state);
  const totalPages = all.length === 0 ? 0 : Math.ceil(all.length / state.pageSize);
  const targetPage = all.length === 0 ? 0 : Math.min(page, totalPages - 1);
  const slice = all.slice(targetPage * state.pageSize, (targetPage + 1) * state.pageSize);
  const keep = slice.some((c) => c.id === state.selectedId);
  const selectedId = keep ? state.selectedId : (slice.length > 0 ? slice[0].id : null);
  if (targetPage === state.page && selectedId === state.selectedId) return state;
  return makeState({ ...state, page: targetPage, selectedId });
}

export function moveSelection(state, catalog, delta) {
  assertState(state);
  assertCatalog(catalog);
  assertOpen(state);
  if (!Number.isInteger(delta)) throw new TypeError('delta must be an integer');
  const all = allForState(catalog, state);
  if (all.length === 0) {
    if (state.selectedId === null && state.page === 0) return state;
    return makeState({ ...state, selectedId: null, page: 0 });
  }
  let idx = all.findIndex((c) => c.id === state.selectedId);
  if (idx === -1) idx = delta > 0 ? -1 : 0;
  const nextIdx = ((idx + delta) % all.length + all.length) % all.length;
  const nextId = all[nextIdx].id;
  const nextPage = Math.floor(nextIdx / state.pageSize);
  if (nextId === state.selectedId && nextPage === state.page) return state;
  return makeState({ ...state, selectedId: nextId, page: nextPage });
}

export function setHovered(state, catalog, id) {
  assertState(state);
  assertCatalog(catalog);
  assertOpen(state);
  const command = requireCommand(catalog, id);
  const all = allForState(catalog, state);
  const idx = all.findIndex((c) => c.id === command.id);
  if (idx === -1) throw new Error(`command not in current results: ${id}`);
  const nextPage = Math.floor(idx / state.pageSize);
  if (state.selectedId === id && state.page === nextPage) return state;
  return makeState({ ...state, selectedId: id, page: nextPage });
}

export function toggleFavorite(state, catalog, id) {
  assertState(state);
  assertCatalog(catalog);
  const command = requireCommand(catalog, id);
  const favorites = state.favorites.includes(command.id)
    ? state.favorites.filter((x) => x !== command.id)
    : [...state.favorites, command.id];
  return makeState({ ...state, favorites });
}

function updatedRecent(recent, id, limit) {
  if (recent[0] === id) return null;
  return [id, ...recent.filter((x) => x !== id)].slice(0, limit);
}

export function recordRecent(state, catalog, id) {
  assertState(state);
  assertCatalog(catalog);
  const command = requireCommand(catalog, id);
  const recent = updatedRecent(state.recent, command.id, state.recentLimit);
  if (recent === null) return state;
  return makeState({ ...state, recent });
}

function normalizeFlags(flags) {
  if (flags === undefined) return {};
  assertPlainObject(flags, 'context flags');
  for (const [key, value] of Object.entries(flags)) {
    if (typeof value !== 'boolean') throw new TypeError(`context flag "${key}" must be a boolean`);
  }
  return flags;
}

export function buildExecutionPlan(command, contextFlags = {}) {
  assertPlainObject(command, 'command');
  if (!isNonEmptyString(command.id) || !isNonEmptyString(command.title)) {
    throw new TypeError('command must have id and title');
  }
  if (!Array.isArray(command.requires) || !command.requires.every((k) => isNonEmptyString(k))) {
    throw new TypeError('command.requires must be an array of non-empty strings');
  }
  if (!RISK_LEVELS.includes(command.risk)) {
    throw new TypeError(`command.risk must be one of ${RISK_LEVELS.join(', ')}`);
  }
  const flags = normalizeFlags(contextFlags);
  const missing = command.requires.filter((key) => flags[key] !== true);
  const executable = missing.length === 0;
  const requiresConfirmation = command.risk === 'high';
  return Object.freeze({
    commandId: command.id,
    title: command.title,
    risk: command.risk,
    executable,
    missing: Object.freeze(missing),
    reason: executable ? null : `missing:${missing.join(',')}`,
    requiresConfirmation,
    nextStep: !executable ? 'blocked' : (requiresConfirmation ? 'confirm' : 'execute'),
  });
}

export function confirmSelection(state, catalog, contextFlags = {}) {
  assertState(state);
  assertCatalog(catalog);
  assertOpen(state);
  if (state.selectedId === null) throw new Error('no command selected');
  const command = requireCommand(catalog, state.selectedId);
  const plan = buildExecutionPlan(command, contextFlags);
  if (!plan.executable) return { state, plan };
  const recent = updatedRecent(state.recent, command.id, state.recentLimit) ?? [...state.recent];
  const nextState = makeState({
    ...state,
    open: false,
    query: '',
    category: null,
    page: 0,
    selectedId: null,
    previous: null,
    recent,
  });
  return { state: nextState, plan };
}
