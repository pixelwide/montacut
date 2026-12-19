/**
 * monta-cut media bin sort/filter/search/selection core (pure, DOM-free, AI/API friendly)
 * 미디어 빈 항목의 정렬·필터·검색·선택 상태 연산만 담당한다.
 * 미디어 풀 표시, 가져오기 큐, 재연결과는 독립적이며 입력 객체를 변경하지 않는다.
 */

export const SORT_KEYS = Object.freeze(['name', 'duration', 'createdAt', 'kind', 'used']);
export const SORT_DIRS = Object.freeze(['asc', 'desc']);
export const KINDS = Object.freeze(['video', 'audio', 'image', 'text']);
export const USED_FILTERS = Object.freeze(['all', 'used', 'unused']);
export const DEFAULT_STATE = Object.freeze({
  sortKey: 'name', sortDir: 'asc', kinds: Object.freeze([]), used: 'all', query: '', selectedIds: Object.freeze([]),
});
export const ERROR_CODES = Object.freeze({
  INVALID_SORT_KEY: 'INVALID_SORT_KEY', INVALID_SORT_DIR: 'INVALID_SORT_DIR', INVALID_KIND: 'INVALID_KIND',
  INVALID_USED_FILTER: 'INVALID_USED_FILTER', INVALID_STATE: 'INVALID_STATE', INVALID_ITEM: 'INVALID_ITEM',
  INVALID_ACTION: 'INVALID_ACTION', INVALID_JSON: 'INVALID_JSON',
});

export class MediaBinError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'MediaBinError';
    this.code = code;
  }
}

const EXT_KIND = Object.freeze({
  mp4: 'video', mov: 'video', mkv: 'video', webm: 'video', avi: 'video', m4v: 'video',
  mp3: 'audio', wav: 'audio', aac: 'audio', m4a: 'audio', flac: 'audio', ogg: 'audio',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', bmp: 'image', svg: 'image',
  txt: 'text', srt: 'text', vtt: 'text', md: 'text', json: 'text', csv: 'text',
});

export function inferKind(name) {
  const m = /\.([a-z0-9]+)$/i.exec(String(name ?? ''));
  return m ? EXT_KIND[m[1].toLowerCase()] ?? null : null;
}

const baseName = (p) => String(p ?? '').replace(/\\/g, '/').split('/').pop() ?? '';
const uniqSorted = (arr) => [...new Set(arr)].sort();
const fail = (code, message) => { throw new MediaBinError(code, message); };

export function normalizeItem(input) {
  if (!input || typeof input !== 'object') fail(ERROR_CODES.INVALID_ITEM, 'item must be an object');
  const id = input.id == null ? '' : String(input.id);
  if (!id) fail(ERROR_CODES.INVALID_ITEM, 'item.id is required');
  const name = baseName(input.name ?? input.filename ?? input.path ?? '');
  const provided = typeof input.kind === 'string' ? input.kind.toLowerCase() : null;
  const kind = KINDS.includes(provided) ? provided : inferKind(name);
  const duration = Number(input.durationMs ?? input.duration ?? 0);
  const createdRaw = input.createdAt ?? input.created ?? 0;
  const created = typeof createdRaw === 'string' ? Date.parse(createdRaw) : Number(createdRaw);
  return {
    ...input, id, name, kind,
    durationMs: Number.isFinite(duration) && duration > 0 ? duration : 0,
    createdAt: Number.isFinite(created) ? created : 0,
    used: Boolean(input.used),
  };
}

export function normalizeState(input = {}) {
  if (input == null || typeof input !== 'object') fail(ERROR_CODES.INVALID_STATE, 'state must be an object');
  const sortKey = input.sortKey ?? DEFAULT_STATE.sortKey;
  if (!SORT_KEYS.includes(sortKey)) fail(ERROR_CODES.INVALID_SORT_KEY, `unknown sortKey: ${sortKey}`);
  const sortDir = input.sortDir ?? DEFAULT_STATE.sortDir;
  if (!SORT_DIRS.includes(sortDir)) fail(ERROR_CODES.INVALID_SORT_DIR, `unknown sortDir: ${sortDir}`);
  const rawKinds = input.kinds ?? [];
  if (!Array.isArray(rawKinds)) fail(ERROR_CODES.INVALID_STATE, 'kinds must be an array');
  const kinds = [];
  for (const k of rawKinds) {
    const kk = String(k).toLowerCase();
    if (!KINDS.includes(kk)) fail(ERROR_CODES.INVALID_KIND, `unknown kind: ${k}`);
    if (!kinds.includes(kk)) kinds.push(kk);
  }
  kinds.sort((a, b) => KINDS.indexOf(a) - KINDS.indexOf(b));
  const used = input.used ?? DEFAULT_STATE.used;
  if (!USED_FILTERS.includes(used)) fail(ERROR_CODES.INVALID_USED_FILTER, `unknown used filter: ${used}`);
  const query = input.query == null ? '' : String(input.query);
  const rawSelected = input.selectedIds ?? [];
  if (!Array.isArray(rawSelected)) fail(ERROR_CODES.INVALID_STATE, 'selectedIds must be an array');
  return { sortKey, sortDir, kinds, used, query, selectedIds: uniqSorted(rawSelected.map(String)) };
}

export const createState = (input) => normalizeState(input);
export const resetState = () => normalizeState(DEFAULT_STATE);

const kindRank = (kind) => { const i = KINDS.indexOf(kind); return i === -1 ? KINDS.length : i; };

function comparePrimary(a, b, key) {
  switch (key) {
    case 'name': {
      const x = a.name.toLowerCase(), y = b.name.toLowerCase();
      return x < y ? -1 : x > y ? 1 : 0;
    }
    case 'duration': return Math.sign(a.durationMs - b.durationMs);
    case 'createdAt': return Math.sign(a.createdAt - b.createdAt);
    case 'kind': return Math.sign(kindRank(a.kind) - kindRank(b.kind));
    case 'used': return Math.sign(Number(a.used) - Number(b.used));
    default: return fail(ERROR_CODES.INVALID_SORT_KEY, `unknown sortKey: ${key}`);
  }
}

/** 안정 정렬: 동점(키 값이 같음)은 입력 순서를 그대로 유지한다. */
export function sortItems(items, sortKey = DEFAULT_STATE.sortKey, sortDir = DEFAULT_STATE.sortDir) {
  if (!SORT_KEYS.includes(sortKey)) fail(ERROR_CODES.INVALID_SORT_KEY, `unknown sortKey: ${sortKey}`);
  if (!SORT_DIRS.includes(sortDir)) fail(ERROR_CODES.INVALID_SORT_DIR, `unknown sortDir: ${sortDir}`);
  const sign = sortDir === 'desc' ? -1 : 1;
  return (items ?? []).map(normalizeItem)
    .map((item, index) => ({ item, index }))
    .sort((p, q) => {
      const c = comparePrimary(p.item, q.item, sortKey) * sign;
      return c !== 0 ? c : p.index - q.index;
    })
    .map((e) => e.item);
}

function normalizeFilters(input = {}) {
  const { kinds, used, query } = normalizeState({ ...DEFAULT_STATE, ...input });
  return { kinds, used, query };
}

function matchesNormalized(it, f) {
  if (f.kinds.length > 0 && !f.kinds.includes(it.kind)) return false;
  if (f.used === 'used' && !it.used) return false;
  if (f.used === 'unused' && it.used) return false;
  const q = f.query.trim().toLowerCase();
  return !q || it.name.toLowerCase().includes(q);
}

export function matchesFilters(item, filters = {}) {
  return matchesNormalized(normalizeItem(item), normalizeFilters(filters));
}

export function filterItems(items = [], filters = {}) {
  const f = normalizeFilters(filters);
  return (items ?? []).map(normalizeItem).filter((it) => matchesNormalized(it, f));
}

export function buildView(items = [], state = DEFAULT_STATE) {
  const st = normalizeState(state);
  const all = (items ?? []).map(normalizeItem);
  const f = { kinds: st.kinds, used: st.used, query: st.query };
  const sorted = sortItems(all.filter((it) => matchesNormalized(it, f)), st.sortKey, st.sortDir);
  const selectedSet = new Set(st.selectedIds);
  const selectedIds = sorted.filter((it) => selectedSet.has(it.id)).map((it) => it.id);
  const resultCount = sorted.length;
  const selectedCount = selectedIds.length;
  return {
    state: st, items: sorted, totalCount: all.length, resultCount, selectedIds, selectedCount,
    allSelected: resultCount > 0 && selectedCount === resultCount,
    partiallySelected: selectedCount > 0 && selectedCount < resultCount,
    filtersActive: st.kinds.length > 0 || st.used !== 'all' || st.query.trim() !== '',
  };
}

export function serializeState(state) { return JSON.stringify(normalizeState(state)); }

export function deserializeState(json) {
  let parsed;
  try { parsed = JSON.parse(json); } catch { fail(ERROR_CODES.INVALID_JSON, 'invalid state JSON'); }
  return normalizeState(parsed);
}

export function applyAction(state, action, items = []) {
  const st = normalizeState(state);
  if (!action || typeof action !== 'object' || typeof action.type !== 'string') {
    fail(ERROR_CODES.INVALID_ACTION, 'action.type is required');
  }
  const done = (next, inverse) => ({ state: normalizeState(next), inverse });
  switch (action.type) {
    case 'sort':
      return done({ ...st, sortKey: action.key, sortDir: action.dir ?? st.sortDir },
        { type: 'sort', key: st.sortKey, dir: st.sortDir });
    case 'filter': {
      const patch = {};
      if (action.kinds !== undefined) patch.kinds = action.kinds;
      if (action.used !== undefined) patch.used = action.used;
      return done({ ...st, ...patch }, { type: 'filter', kinds: st.kinds, used: st.used });
    }
    case 'query':
      return done({ ...st, query: action.query ?? '' }, { type: 'query', query: st.query });
    case 'toggle': {
      const id = String(action.id ?? '');
      if (!id) fail(ERROR_CODES.INVALID_ACTION, 'toggle requires id');
      const selectedIds = st.selectedIds.includes(id)
        ? st.selectedIds.filter((x) => x !== id) : [...st.selectedIds, id];
      return done({ ...st, selectedIds }, { type: 'toggle', id });
    }
    case 'selectAll': {
      const visible = buildView(items, st).items.map((it) => it.id);
      return done({ ...st, selectedIds: uniqSorted([...st.selectedIds, ...visible]) },
        { type: 'setSelection', selectedIds: st.selectedIds });
    }
    case 'invert': {
      const visible = buildView(items, st).items.map((it) => it.id);
      const visibleSet = new Set(visible);
      const hidden = st.selectedIds.filter((id) => !visibleSet.has(id));
      const toggled = visible.filter((id) => !st.selectedIds.includes(id));
      return done({ ...st, selectedIds: [...hidden, ...toggled] },
        { type: 'setSelection', selectedIds: st.selectedIds });
    }
    case 'clearSelection':
      return done({ ...st, selectedIds: [] }, { type: 'setSelection', selectedIds: st.selectedIds });
    case 'setSelection':
      return done({ ...st, selectedIds: action.selectedIds ?? [] },
        { type: 'setSelection', selectedIds: st.selectedIds });
    case 'reset':
      return { state: resetState(), inverse: { type: 'restore', state: st } };
    case 'restore':
      return { state: normalizeState(action.state), inverse: { type: 'restore', state: st } };
    default:
      return fail(ERROR_CODES.INVALID_ACTION, `unknown action type: ${action.type}`);
  }
}

export function applyInverse(state, inverse, items = []) {
  return applyAction(state, inverse, items).state;
}

/** inverses는 적용한 순서대로 전달. 역순으로 되돌린다. */
export function undoActions(state, inverses = [], items = []) {
  return inverses.reduceRight((acc, inv) => applyInverse(acc, inv, items), normalizeState(state));
}

/** AI/API 레시피 실행: { items, state?, actions?, undo? } */
export function runRecipe(recipe) {
  try {
    if (!recipe || typeof recipe !== 'object') fail(ERROR_CODES.INVALID_ACTION, 'recipe must be an object');
    const items = recipe.items ?? [];
    let state = normalizeState(recipe.state ?? DEFAULT_STATE);
    const actions = recipe.actions ?? (recipe.action ? [recipe.action] : []);
    if (!Array.isArray(actions)) fail(ERROR_CODES.INVALID_ACTION, 'actions must be an array');
    const inverses = [];
    for (const action of actions) {
      const r = applyAction(state, action, items);
      state = r.state;
      inverses.push(r.inverse);
    }
    if (Array.isArray(recipe.undo)) state = undoActions(state, recipe.undo, items);
    return { ok: true, state, inverses, view: buildView(items, state) };
  } catch (err) {
    if (err instanceof MediaBinError) return { ok: false, error: { code: err.code, message: err.message } };
    throw err;
  }
}
