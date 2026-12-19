// clip-bookmark.mjs — 클립 단위 북마크 모델 (순수 ESM, DOM·I/O 없음)
//
// 클립을 북마크로 표시하고 색상·메모·라벨을 관리하며, 타임라인 순서로
// 다음/이전 북마크를 탐색한다. 모든 변경은 불변 갱신이며 입력을 바꾸지 않는다.

export const SCHEMA_VERSION = 1;
export const CLIP_BOOKMARK_SCHEMA_VERSION = SCHEMA_VERSION;
export const MAX_NOTE_LENGTH = 200;
export const MAX_LABEL_LENGTH = 120;

export const BOOKMARK_COLOR_PRESETS = Object.freeze([
  Object.freeze({ id: 'yellow', label: '노랑', hex: '#f5c518' }),
  Object.freeze({ id: 'green', label: '초록', hex: '#34c759' }),
  Object.freeze({ id: 'blue', label: '파랑', hex: '#0a84ff' }),
  Object.freeze({ id: 'pink', label: '분홍', hex: '#ff375f' }),
  Object.freeze({ id: 'purple', label: '보라', hex: '#bf5af2' }),
  Object.freeze({ id: 'red', label: '빨강', hex: '#ff453a' }),
]);
export const BOOKMARK_COLORS = Object.freeze(BOOKMARK_COLOR_PRESETS.map((p) => p.id));
export const CLIP_BOOKMARK_COLORS = BOOKMARK_COLORS;
export const DEFAULT_BOOKMARK_COLOR = 'yellow';

const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

function fail(message) {
  throw new TypeError(`clip-bookmark: ${message}`);
}

function normalizeClipId(value) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    fail(`clipId must be a string or number, got ${typeof value}`);
  }
  const id = String(value).trim();
  if (!id) fail('clipId must not be empty');
  return id;
}

function normalizeLabel(label, fallback) {
  if (label === undefined || label === null) return fallback;
  if (typeof label !== 'string') fail(`label must be a string, got ${typeof label}`);
  const trimmed = label.trim();
  if (!trimmed) return fallback;
  return trimmed.length > MAX_LABEL_LENGTH ? trimmed.slice(0, MAX_LABEL_LENGTH) : trimmed;
}

export function normalizeBookmarkColor(color) {
  return BOOKMARK_COLORS.includes(color) ? color : DEFAULT_BOOKMARK_COLOR;
}

export function normalizeBookmarkNote(note) {
  if (typeof note !== 'string') return '';
  const trimmed = note.trim();
  return trimmed.length > MAX_NOTE_LENGTH ? trimmed.slice(0, MAX_NOTE_LENGTH) : trimmed;
}

function normalizeClip(input) {
  if (typeof input === 'string' || typeof input === 'number') {
    const clipId = normalizeClipId(input);
    return { clipId, label: `Clip ${clipId}`, startMs: undefined };
  }
  if (!input || typeof input !== 'object') fail('clip must be a clip object, id, or string');
  const clipId = normalizeClipId(input.id ?? input.clipId);
  const rawStart = input.startMs ?? input.start;
  const startMs = isFiniteNumber(rawStart) ? rawStart : undefined;
  const label = normalizeLabel(
    input.label ?? input.name ?? input.title,
    `Clip ${clipId}`,
  );
  return { clipId, label, startMs };
}

function assertState(state) {
  if (!state || typeof state !== 'object') fail('state must be an object');
  if (state.version !== SCHEMA_VERSION) fail(`unsupported schema version: ${String(state.version)}`);
  if (!Array.isArray(state.bookmarks)) fail('state.bookmarks must be an array');
}

function sortBookmarks(bookmarks) {
  return bookmarks
    .map((bookmark, index) => ({ bookmark, index }))
    .sort((a, b) => {
      const aStart = a.bookmark.startMs;
      const bStart = b.bookmark.startMs;
      const aFinite = isFiniteNumber(aStart);
      const bFinite = isFiniteNumber(bStart);
      if (aFinite && bFinite && aStart !== bStart) return aStart - bStart;
      if (aFinite !== bFinite) return aFinite ? -1 : 1;
      if (a.bookmark.clipId !== b.bookmark.clipId) {
        return a.bookmark.clipId < b.bookmark.clipId ? -1 : 1;
      }
      return a.index - b.index;
    })
    .map(({ bookmark }) => bookmark);
}

function findIndex(state, clipId) {
  const id = normalizeClipId(clipId);
  const index = state.bookmarks.findIndex((bookmark) => bookmark.clipId === id);
  if (index === -1) throw new RangeError(`clip-bookmark: unknown bookmark: ${id}`);
  return index;
}

function makeBookmark(clip, options = {}) {
  const { clipId, label, startMs } = normalizeClip(clip);
  const bookmark = {
    clipId,
    label: normalizeLabel(options.label ?? options.name, label),
    color: normalizeBookmarkColor(options.color),
    note: normalizeBookmarkNote(options.note),
  };
  if (isFiniteNumber(startMs)) bookmark.startMs = startMs;
  return bookmark;
}

export function createState(input = {}) {
  const raw = Array.isArray(input) ? input : input && input.bookmarks;
  const state = { version: SCHEMA_VERSION, bookmarks: [] };
  if (!raw) return state;
  if (!Array.isArray(raw)) fail('bookmarks must be an array');
  for (const item of raw) {
    if (!item || typeof item !== 'object') fail('bookmark must be an object');
    const bookmark = makeBookmark(
      { id: item.clipId ?? item.id, label: item.label ?? item.name, startMs: item.startMs },
      item,
    );
    if (state.bookmarks.some((b) => b.clipId === bookmark.clipId)) {
      fail(`duplicate bookmark clipId: ${bookmark.clipId}`);
    }
    state.bookmarks.push(bookmark);
  }
  return { ...state, bookmarks: sortBookmarks(state.bookmarks) };
}

export const createBookmarkState = createState;
export const createClipBookmarkState = createState;

export function listBookmarks(state) {
  assertState(state);
  return state.bookmarks.map((bookmark) => ({ ...bookmark }));
}

export function isBookmarked(state, clipId) {
  assertState(state);
  const id = normalizeClipId(clipId);
  return state.bookmarks.some((bookmark) => bookmark.clipId === id);
}

export function getBookmark(state, clipId) {
  assertState(state);
  const id = normalizeClipId(clipId);
  const found = state.bookmarks.find((bookmark) => bookmark.clipId === id);
  return found ? { ...found } : null;
}

export function addBookmark(state, clip, options = {}) {
  assertState(state);
  const bookmark = makeBookmark(clip, options);
  const existing = state.bookmarks.findIndex((b) => b.clipId === bookmark.clipId);
  if (existing !== -1) {
    const current = state.bookmarks[existing];
    const merged = {
      ...current,
      label: bookmark.label,
      color: options.color !== undefined ? bookmark.color : current.color,
      note: options.note !== undefined ? bookmark.note : current.note,
    };
    if (bookmark.startMs !== undefined) merged.startMs = bookmark.startMs;
    const bookmarks = [...state.bookmarks];
    bookmarks[existing] = merged;
    return { ...state, bookmarks: sortBookmarks(bookmarks) };
  }
  return { ...state, bookmarks: sortBookmarks([...state.bookmarks, bookmark]) };
}

export const addClipBookmark = addBookmark;

export function removeBookmark(state, clipId) {
  assertState(state);
  const id = normalizeClipId(clipId);
  return { ...state, bookmarks: state.bookmarks.filter((bookmark) => bookmark.clipId !== id) };
}

export const removeClipBookmark = removeBookmark;

export function toggleBookmark(state, clip, options = {}) {
  assertState(state);
  const id = normalizeClipId(typeof clip === 'object' && clip !== null ? (clip.id ?? clip.clipId) : clip);
  return isBookmarked(state, id) ? removeBookmark(state, id) : addBookmark(state, clip, options);
}

export const toggleClipBookmark = toggleBookmark;

export function updateBookmark(state, clipId, patch = {}) {
  assertState(state);
  const index = findIndex(state, clipId);
  const current = state.bookmarks[index];
  const next = { ...current };
  if ('label' in patch || 'name' in patch) {
    next.label = normalizeLabel(patch.label ?? patch.name, current.label);
  }
  if ('color' in patch) next.color = normalizeBookmarkColor(patch.color);
  if ('note' in patch) next.note = normalizeBookmarkNote(patch.note);
  if ('startMs' in patch) {
    if (isFiniteNumber(patch.startMs)) next.startMs = patch.startMs;
    else delete next.startMs;
  }
  const bookmarks = [...state.bookmarks];
  bookmarks[index] = next;
  return { ...state, bookmarks: sortBookmarks(bookmarks) };
}

export const updateClipBookmark = updateBookmark;
export const renameBookmark = (state, clipId, label) => updateBookmark(state, clipId, { label });
export const setBookmarkColor = (state, clipId, color) => updateBookmark(state, clipId, { color });
export const setBookmarkNote = (state, clipId, note) => updateBookmark(state, clipId, { note });

export function clearBookmarks(state) {
  assertState(state);
  return { ...state, bookmarks: [] };
}

export function findNextBookmark(state, fromMs) {
  assertState(state);
  const t = isFiniteNumber(fromMs) ? fromMs : 0;
  return state.bookmarks.find((bookmark) => isFiniteNumber(bookmark.startMs) && bookmark.startMs > t) ?? null;
}

export function findPreviousBookmark(state, fromMs) {
  assertState(state);
  const t = isFiniteNumber(fromMs) ? fromMs : 0;
  for (let i = state.bookmarks.length - 1; i >= 0; i -= 1) {
    const bookmark = state.bookmarks[i];
    if (isFiniteNumber(bookmark.startMs) && bookmark.startMs < t) return bookmark;
  }
  return null;
}

export function serializeBookmarks(state) {
  assertState(state);
  return JSON.stringify({
    version: SCHEMA_VERSION,
    bookmarks: sortBookmarks(state.bookmarks).map((bookmark) => ({ ...bookmark })),
  });
}

export const serializeClipBookmarks = serializeBookmarks;

export function deserializeBookmarks(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      return createState();
    }
  }
  if (!data || typeof data !== 'object') return createState();
  const raw = Array.isArray(data) ? data : data.bookmarks;
  if (!Array.isArray(raw)) return createState();
  const seen = new Set();
  const bookmarks = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rawId = item.clipId ?? item.id;
    if (typeof rawId !== 'string' && typeof rawId !== 'number') continue;
    const clipId = String(rawId).trim();
    if (!clipId || seen.has(clipId)) continue;
    seen.add(clipId);
    const bookmark = {
      clipId,
      label: normalizeLabel(item.label ?? item.name, `Clip ${clipId}`),
      color: normalizeBookmarkColor(item.color),
      note: normalizeBookmarkNote(item.note),
    };
    const startMs = item.startMs ?? item.start;
    if (isFiniteNumber(startMs)) bookmark.startMs = startMs;
    bookmarks.push(bookmark);
  }
  return { version: SCHEMA_VERSION, bookmarks: sortBookmarks(bookmarks) };
}

export const deserializeClipBookmarks = deserializeBookmarks;

export const CLIP_BOOKMARK_COMMAND_TYPES = Object.freeze([
  'add', 'addBookmark', 'remove', 'removeBookmark', 'toggle', 'toggleBookmark',
  'update', 'updateBookmark', 'rename', 'setColor', 'setNote', 'clear',
]);

export function executeBookmarkCommand(state, command) {
  assertState(state);
  if (!command || typeof command !== 'object') fail('command must be an object');
  const type = command.type;
  switch (type) {
    case 'add':
    case 'addBookmark':
      return addBookmark(state, command.clip ?? command.clipId, command);
    case 'remove':
    case 'removeBookmark':
      return removeBookmark(state, command.clipId ?? command.clip);
    case 'toggle':
    case 'toggleBookmark':
      return toggleBookmark(state, command.clip ?? command.clipId, command);
    case 'update':
    case 'updateBookmark':
      return updateBookmark(state, command.clipId, command.patch ?? command);
    case 'rename':
      return renameBookmark(state, command.clipId, command.label ?? command.name);
    case 'setColor':
      return setBookmarkColor(state, command.clipId, command.color);
    case 'setNote':
      return setBookmarkNote(state, command.clipId, command.note);
    case 'clear':
      return clearBookmarks(state);
    default:
      throw new RangeError(`clip-bookmark: unknown command type: ${String(type)}`);
  }
}

export function runBookmarkRecipe(state, recipe) {
  const steps = Array.isArray(recipe) ? recipe : recipe && recipe.steps;
  if (!Array.isArray(steps)) fail('recipe steps must be an array');
  return steps.reduce((current, command) => executeBookmarkCommand(current, command), state);
}

export const executeClipBookmarkCommand = executeBookmarkCommand;
export const runClipBookmarkRecipe = runBookmarkRecipe;

export function getBookmarkUiModel(state) {
  assertState(state);
  const bookmarks = state.bookmarks.map((bookmark) => ({
    clipId: bookmark.clipId,
    label: bookmark.label,
    color: bookmark.color,
    note: bookmark.note,
    icon: 'bookmark.fill',
    ariaLabel: `${bookmark.label} 북마크 해제`,
  }));
  return {
    count: bookmarks.length,
    bookmarkedIds: bookmarks.map((bookmark) => bookmark.clipId),
    bookmarks,
  };
}
