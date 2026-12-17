// 몬타컷 단축키 도움말 검색·분류·정규화 순수 모듈 (DOM 의존 없음)

export const CATEGORIES = Object.freeze([
  Object.freeze({ id: 'edit', label: '편집' }),
  Object.freeze({ id: 'playback', label: '재생' }),
  Object.freeze({ id: 'timeline', label: '타임라인' }),
  Object.freeze({ id: 'file', label: '파일' }),
]);

export const FALLBACK_CATEGORY = Object.freeze({ id: 'other', label: '기타' });

export const SERIALIZATION_VERSION = 1;

const MODIFIER_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'];

const MODIFIER_ALIASES = new Map([
  ['ctrl', 'Ctrl'], ['control', 'Ctrl'], ['ctl', 'Ctrl'], ['⌃', 'Ctrl'],
  ['alt', 'Alt'], ['option', 'Alt'], ['opt', 'Alt'], ['⌥', 'Alt'],
  ['shift', 'Shift'], ['⇧', 'Shift'],
  ['cmd', 'Meta'], ['command', 'Meta'], ['meta', 'Meta'],
  ['super', 'Meta'], ['win', 'Meta'], ['⌘', 'Meta'],
]);

const KEY_ALIASES = new Map([
  ['space', 'Space'], ['spacebar', 'Space'],
  ['enter', 'Enter'], ['return', 'Enter'], ['↵', 'Enter'],
  ['esc', 'Escape'], ['escape', 'Escape'],
  ['tab', 'Tab'],
  ['backspace', 'Backspace'], ['bksp', 'Backspace'],
  ['delete', 'Delete'], ['del', 'Delete'],
  ['insert', 'Insert'], ['ins', 'Insert'],
  ['up', 'ArrowUp'], ['arrowup', 'ArrowUp'],
  ['down', 'ArrowDown'], ['arrowdown', 'ArrowDown'],
  ['left', 'ArrowLeft'], ['arrowleft', 'ArrowLeft'],
  ['right', 'ArrowRight'], ['arrowright', 'ArrowRight'],
  ['home', 'Home'], ['end', 'End'],
  ['pageup', 'PageUp'], ['pagedown', 'PageDown'],
  ['plus', '+'], ['minus', '-'],
  ['comma', ','], ['period', '.'], ['dot', '.'],
  ['slash', '/'], ['backslash', '\\'],
  ['semicolon', ';'], ['quote', "'"], ['backtick', '`'],
]);

const CATEGORY_LOOKUP = new Map();
for (const category of CATEGORIES) {
  CATEGORY_LOOKUP.set(category.id.toLowerCase(), category.id);
  CATEGORY_LOOKUP.set(category.label.toLowerCase(), category.id);
}

function normalizeKeyToken(token) {
  const lower = token.toLowerCase();
  if (KEY_ALIASES.has(lower)) return KEY_ALIASES.get(lower);
  if (/^f([1-9]|1[0-2])$/.test(lower)) return lower.toUpperCase();
  return token.toUpperCase();
}

/** "shift + cmd + z" / ['cmd','shift','z'] -> "Shift+Meta+Z" (빈 값은 "") */
export function normalizeKeyCombo(input) {
  if (Array.isArray(input)) input = input.join('+');
  const raw = String(input ?? '').trim();
  if (!raw) return '';

  const compact = raw.replace(/\s*\+\s*/g, '+').replace(/\s+/g, ' ').trim();
  let tokens;
  if (compact === '+') {
    tokens = ['+'];
  } else if (compact.endsWith('++')) {
    tokens = compact.slice(0, -2).split(/[+\s]+/).filter(Boolean);
    tokens.push('+');
  } else {
    tokens = compact.split(/[+\s]+/).filter(Boolean);
  }
  if (tokens.length === 0) return '';

  const modifiers = new Set();
  const keys = [];
  for (const token of tokens) {
    const modifier = MODIFIER_ALIASES.get(token.toLowerCase());
    if (modifier) modifiers.add(modifier);
    else keys.push(normalizeKeyToken(token));
  }

  const ordered = MODIFIER_ORDER.filter((m) => modifiers.has(m));
  if (keys.length > 0) ordered.push(keys.join(' '));
  return ordered.join('+');
}

/** 알 수 없는 분류(또는 빈 값)는 'other'로 폴백 */
export function normalizeCategory(value) {
  const key = String(value ?? '').trim().toLowerCase();
  if (!key) return FALLBACK_CATEGORY.id;
  return CATEGORY_LOOKUP.get(key) ?? FALLBACK_CATEGORY.id;
}

export function getCategory(id) {
  const normalized = normalizeCategory(id);
  return CATEGORIES.find((c) => c.id === normalized) ?? { ...FALLBACK_CATEGORY };
}

export function normalizeShortcut(entry, index = 0) {
  const source = entry && typeof entry === 'object' ? entry : {};
  const id = String(source.id ?? '').trim() || `shortcut-${index + 1}`;
  return {
    id,
    name: String(source.name ?? source.title ?? '').trim(),
    description: String(source.description ?? source.desc ?? '').trim(),
    keys: normalizeKeyCombo(source.keys ?? source.combo ?? source.shortcut ?? ''),
    category: normalizeCategory(source.category),
  };
}

export function normalizeShortcuts(list) {
  return Array.isArray(list) ? list.map((entry, i) => normalizeShortcut(entry, i)) : [];
}

/** 정규화 기준 중복 키 조합 탐지 */
export function findDuplicateShortcuts(list) {
  const groups = new Map();
  for (const shortcut of normalizeShortcuts(list)) {
    if (!shortcut.keys) continue;
    if (!groups.has(shortcut.keys)) groups.set(shortcut.keys, []);
    groups.get(shortcut.keys).push(shortcut);
  }
  return [...groups.entries()]
    .filter(([, shortcuts]) => shortcuts.length > 1)
    .map(([combo, shortcuts]) => ({ combo, shortcuts }));
}

function normalizeCategoryFilter(value) {
  const key = String(value ?? '').trim().toLowerCase();
  if (!key || key === 'all' || key === '전체') return null;
  return normalizeCategory(key);
}

/** 이름·설명 대소문자 무시 검색 + 분류 필터(빈 검색어/전체는 모두 통과) */
export function searchShortcuts(list, options = {}) {
  const { query = '', category = 'all' } = options ?? {};
  const needle = String(query ?? '').trim().toLowerCase();
  const categoryId = normalizeCategoryFilter(category);
  return normalizeShortcuts(list).filter((entry) => {
    if (categoryId && entry.category !== categoryId) return false;
    if (!needle) return true;
    return (
      entry.name.toLowerCase().includes(needle) ||
      entry.description.toLowerCase().includes(needle)
    );
  });
}

/** 검색·필터 결과를 편집→재생→타임라인→파일→기타 순으로 그룹핑(빈 그룹 제외) */
export function groupByCategory(list, options = {}) {
  const matched = searchShortcuts(list, options);
  const buckets = new Map();
  for (const entry of matched) {
    if (!buckets.has(entry.category)) buckets.set(entry.category, []);
    buckets.get(entry.category).push(entry);
  }
  return [...CATEGORIES, FALLBACK_CATEGORY]
    .filter((category) => buckets.has(category.id))
    .map((category) => ({
      category: { ...category },
      shortcuts: buckets.get(category.id),
    }));
}

/** UI/AI 레시피용 단일 진입점 */
export function buildShortcutHelpView(list, options = {}) {
  const entries = normalizeShortcuts(list);
  const matched = searchShortcuts(entries, options);
  return {
    total: entries.length,
    matched: matched.length,
    groups: groupByCategory(entries, options),
    duplicates: findDuplicateShortcuts(entries),
  };
}

export function serializeShortcuts(list) {
  return JSON.stringify({
    version: SERIALIZATION_VERSION,
    shortcuts: normalizeShortcuts(list),
  });
}

export function deserializeShortcuts(serialized) {
  if (typeof serialized !== 'string' || !serialized.trim()) return [];
  try {
    const data = JSON.parse(serialized);
    const list = Array.isArray(data) ? data : data?.shortcuts;
    return normalizeShortcuts(list);
  } catch {
    return [];
  }
}
