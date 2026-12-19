// 몬타컷 단축키 설정·키맵 충돌 해결 순수 모듈 (DOM/전역 단축키 실행 의존 없음)

export class KeymapError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'KeymapError';
    this.code = code;
  }
}

const MOD_ORDER = ['ctrl', 'alt', 'shift', 'meta'];
const MOD_ALIAS = {
  ctrl: 'ctrl', control: 'ctrl',
  alt: 'alt', option: 'alt',
  shift: 'shift',
  meta: 'meta', cmd: 'meta', command: 'meta', super: 'meta', win: 'meta',
};
export const RESERVED_KEYS = new Set([
  'ctrl', 'control', 'alt', 'option', 'shift', 'meta', 'cmd', 'command', 'super', 'win',
  'capslock', 'numlock', 'scrolllock', 'contextmenu',
]);
const NAMED_KEYS = new Set([
  'enter', 'escape', 'space', 'tab', 'backspace', 'delete', 'insert',
  'home', 'end', 'pageup', 'pagedown',
  'arrowup', 'arrowdown', 'arrowleft', 'arrowright',
  ...Array.from({ length: 24 }, (_, i) => `f${i + 1}`),
  'comma', 'period', 'slash', 'backslash', 'semicolon', 'quote',
  'bracketleft', 'bracketright', 'minus', 'equal', 'backquote',
]);
const KEY_ALIAS = {
  esc: 'escape', return: 'enter', del: 'delete', ' ': 'space', spacebar: 'space',
  up: 'arrowup', down: 'arrowdown', left: 'arrowleft', right: 'arrowright',
  arrowup: 'arrowup', arrowdown: 'arrowdown', arrowleft: 'arrowleft', arrowright: 'arrowright',
};
const DISPLAY_MOD = { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: 'Meta' };
const DISPLAY_KEY = {
  arrowup: 'ArrowUp', arrowdown: 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight',
  pageup: 'PageUp', pagedown: 'PageDown', enter: 'Enter', escape: 'Escape', space: 'Space',
  tab: 'Tab', backspace: 'Backspace', delete: 'Delete', insert: 'Insert', home: 'Home', end: 'End',
};
const SERIAL_VERSION = 1;
const STATE_FIELDS = ['version', 'commands', 'overrides'];
const COMMAND_FIELDS = ['id', 'label', 'category', 'defaultCombo'];

const fail = (code, message) => { throw new KeymapError(code, message); };
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function normalizeKeyToken(raw) {
  const t = String(raw).trim().toLowerCase();
  if (!t) fail('INVALID_COMBO', '빈 키 토큰');
  if (RESERVED_KEYS.has(t)) fail('RESERVED_KEY', `예약 키: ${raw}`);
  const k = KEY_ALIAS[t] ?? t;
  if (k.length === 1) {
    if (/^[a-z0-9]$/.test(k)) return k;
    if (/^[!-~]$/.test(t)) return t;
    fail('INVALID_KEY', `알 수 없는 키: ${raw}`);
  }
  if (NAMED_KEYS.has(k)) return k;
  fail('INVALID_KEY', `알 수 없는 키: ${raw}`);
}

/** 키 조합(문자열 또는 {modifiers, key})을 정규화된 "ctrl+shift+k" 형태로 반환 */
export function normalizeCombo(input) {
  let mods = [];
  let keyPart;
  if (typeof input === 'string') {
    const raw = input.trim();
    if (!raw) fail('MODIFIER_ONLY', '키 조합이 비어 있음');
    const parts = raw.split('+').map((p) => p.trim());
    if (parts.some((p) => p === '')) fail('INVALID_COMBO', `잘못된 키 조합: ${input}`);
    if (parts.every((p) => MOD_ALIAS[p.toLowerCase()] !== undefined)) {
      fail('MODIFIER_ONLY', `수식키만으로는 바인딩 불가: ${input}`);
    }
    keyPart = parts.pop();
    for (const p of parts) {
      const m = MOD_ALIAS[p.toLowerCase()];
      if (!m) fail('INVALID_COMBO', `알 수 없는 수식키: ${p}`);
      mods.push(m);
    }
  } else if (input && typeof input === 'object' && !Array.isArray(input)) {
    const list = input.modifiers ?? [];
    if (!Array.isArray(list)) fail('INVALID_COMBO', 'modifiers는 배열이어야 함');
    for (const p of list) {
      const m = MOD_ALIAS[String(p).trim().toLowerCase()];
      if (!m) fail('INVALID_COMBO', `알 수 없는 수식키: ${p}`);
      mods.push(m);
    }
    if (input.key === undefined || input.key === null || String(input.key).trim() === '') {
      fail('MODIFIER_ONLY', '주키가 없음');
    }
    keyPart = String(input.key);
  } else {
    fail('INVALID_COMBO', '키 조합 형식이 아님');
  }
  if (mods.length === 0 && MOD_ALIAS[String(keyPart).trim().toLowerCase()] !== undefined) {
    fail('MODIFIER_ONLY', `수식키만으로는 바인딩 불가: ${input}`);
  }
  const key = normalizeKeyToken(keyPart);
  const uniq = MOD_ORDER.filter((m) => mods.includes(m));
  return [...uniq, key].join('+');
}

/** 캡처된 입력 검증 후 정규화. 실패 시 KeymapError */
export function captureCombo(input) {
  return normalizeCombo(input);
}

/** 표시용 문자열: "Ctrl+Shift+K" */
export function comboToDisplay(combo) {
  const norm = normalizeCombo(combo);
  return norm.split('+').map((p) => {
    if (DISPLAY_MOD[p]) return DISPLAY_MOD[p];
    if (DISPLAY_KEY[p]) return DISPLAY_KEY[p];
    if (/^f\d+$/.test(p)) return p.toUpperCase();
    return p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1);
  }).join('+');
}

function deepFreeze(v) {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}

function makeState(commands, overrides) {
  return deepFreeze({ commands, overrides });
}

function normalizeCommand(cmd, seen) {
  if (!cmd || typeof cmd !== 'object') fail('INVALID_COMMAND', '명령 객체가 아님');
  const { id, label, category, defaultCombo = null } = cmd;
  if (typeof id !== 'string' || !id.trim()) fail('INVALID_COMMAND', '명령 id 필요');
  if (seen.has(id)) fail('DUPLICATE_COMMAND_ID', `중복 명령 id: ${id}`);
  seen.add(id);
  if (typeof label !== 'string' || !label.trim()) fail('INVALID_COMMAND', `표시명 필요: ${id}`);
  if (typeof category !== 'string' || !category.trim()) fail('INVALID_COMMAND', `카테고리 필요: ${id}`);
  const combo = defaultCombo === null ? null : normalizeCombo(defaultCombo);
  return { id, label, category, defaultCombo: combo };
}

/** 빈 키맵 허용. 중복 id 거부. 기본값은 정규화 저장 */
export function createKeymapState(commands = []) {
  if (!Array.isArray(commands)) fail('INVALID_COMMAND', 'commands는 배열이어야 함');
  const seen = new Set();
  const list = commands.map((c) => normalizeCommand(c, seen));
  return makeState(list, {});
}

function requireCommand(state, id) {
  const cmd = state.commands.find((c) => c.id === id);
  if (!cmd) fail('UNKNOWN_COMMAND', `알 수 없는 명령: ${id}`);
  return cmd;
}

function effective(state, cmd) {
  return hasOwn(state.overrides, cmd.id) ? state.overrides[cmd.id] : cmd.defaultCombo;
}

function sourceOf(state, cmd) {
  if (hasOwn(state.overrides, cmd.id)) return state.overrides[cmd.id] === null ? 'unbound' : 'user';
  return cmd.defaultCombo === null ? 'unbound' : 'default';
}

function withOverrides(state, next) {
  const keys = Object.keys(next);
  if (keys.length === Object.keys(state.overrides).length &&
      keys.every((k) => hasOwn(state.overrides, k) && state.overrides[k] === next[k])) {
    return state;
  }
  const sorted = {};
  for (const k of keys.sort()) sorted[k] = next[k];
  return makeState(state.commands, sorted);
}

/** 명령의 유효 키 조합(미바인딩이면 null) */
export function getEffectiveCombo(state, commandId) {
  return effective(state, requireCommand(state, commandId));
}

/** 바인딩 목록(명령 순서 유지) */
export function listBindings(state) {
  return state.commands.map((cmd) => ({
    id: cmd.id,
    label: cmd.label,
    category: cmd.category,
    combo: effective(state, cmd),
    source: sourceOf(state, cmd),
  }));
}

/** 같은 조합을 쓰는 명령 목록(충돌 목록). combo 오름차순 */
export function findConflicts(state) {
  const byCombo = new Map();
  for (const cmd of state.commands) {
    const combo = effective(state, cmd);
    if (!combo) continue;
    if (!byCombo.has(combo)) byCombo.set(combo, []);
    byCombo.get(combo).push(cmd.id);
  }
  return [...byCombo.entries()]
    .filter(([, ids]) => ids.length > 1)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([combo, commandIds]) => ({ combo, commandIds }));
}

/** 대상 명령이 combo로 바인딩될 때 충돌하는 다른 명령들 */
export function getConflict(state, commandId, comboInput) {
  const cmd = requireCommand(state, commandId);
  const combo = normalizeCombo(comboInput);
  const commandIds = state.commands
    .filter((c) => c.id !== cmd.id && effective(state, c) === combo)
    .map((c) => c.id);
  return { combo, commandIds };
}

/** 명령에 키 조합 바인딩. policy: overwrite | swap | cancel */
export function bindKey(state, commandId, comboInput, { policy = 'overwrite' } = {}) {
  const cmd = requireCommand(state, commandId);
  if (!['overwrite', 'swap', 'cancel'].includes(policy)) fail('INVALID_POLICY', `알 수 없는 정책: ${policy}`);
  const combo = normalizeCombo(comboInput);
  const conflicts = state.commands.filter((c) => c.id !== cmd.id && effective(state, c) === combo);

  if (conflicts.length > 0 && policy === 'cancel') return state;

  const prev = effective(state, cmd);
  if (conflicts.length === 0 && prev === combo) return state;

  const next = { ...state.overrides };
  const setBinding = (target, value) => {
    if (value === null) next[target.id] = null;
    else if (target.defaultCombo === value) delete next[target.id];
    else next[target.id] = value;
  };

  if (conflicts.length > 0 && policy === 'swap') {
    if (conflicts.length > 1) fail('AMBIGUOUS_SWAP', `교환 대상이 여러 개: ${conflicts.map((c) => c.id).join(',')}`);
    const other = conflicts[0];
    setBinding(other, prev);
    setBinding(cmd, combo);
  } else {
    for (const other of conflicts) next[other.id] = null;
    setBinding(cmd, combo);
  }
  return withOverrides(state, next);
}

/** 명령 바인딩 해제(기본값이 있어도 미바인딩) */
export function unbindKey(state, commandId) {
  const cmd = requireCommand(state, commandId);
  if (hasOwn(state.overrides, commandId) && state.overrides[commandId] === null) return state;
  if (!hasOwn(state.overrides, commandId) && cmd.defaultCombo === null) return state;
  return withOverrides(state, { ...state.overrides, [commandId]: null });
}

/** 명령을 기본값으로 복원 */
export function restoreDefault(state, commandId) {
  requireCommand(state, commandId);
  if (!hasOwn(state.overrides, commandId)) return state;
  const next = { ...state.overrides };
  delete next[commandId];
  return withOverrides(state, next);
}

/** 카테고리 내 모든 사용자 변경 초기화 */
export function resetCategory(state, category) {
  if (typeof category !== 'string' || !category) fail('INVALID_CATEGORY', '카테고리 필요');
  const ids = new Set(state.commands.filter((c) => c.category === category).map((c) => c.id));
  const next = {};
  let changed = false;
  for (const [k, v] of Object.entries(state.overrides)) {
    if (ids.has(k)) changed = true;
    else next[k] = v;
  }
  return changed ? withOverrides(state, next) : state;
}

/** 전체 사용자 변경 초기화 */
export function resetAll(state) {
  return Object.keys(state.overrides).length === 0 ? state : makeState(state.commands, {});
}

/** 검색·필터: 명령명/id/키 조합 문자열, 카테고리, 미바인딩만 */
export function searchBindings(state, { query = '', category = null, unboundOnly = false } = {}) {
  const q = String(query).trim().toLowerCase();
  let qCombo = null;
  if (q) {
    try { qCombo = normalizeCombo(q); } catch { /* 명령명 검색어로 간주 */ }
  }
  return listBindings(state).filter((b) => {
    if (category !== null && b.category !== category) return false;
    if (unboundOnly && b.combo !== null) return false;
    if (!q) return true;
    const display = b.combo ? comboToDisplay(b.combo) : '';
    if (b.label.toLowerCase().includes(q) || b.id.toLowerCase().includes(q)) return true;
    if (b.combo) {
      if (b.combo.includes(q) || display.toLowerCase().includes(q)) return true;
      if (qCombo && b.combo === qCombo) return true;
    }
    return false;
  });
}

/** 직렬화(JSON 문자열) */
export function serializeKeymap(state) {
  return JSON.stringify({
    version: SERIAL_VERSION,
    commands: state.commands.map((c) => ({
      id: c.id, label: c.label, category: c.category, defaultCombo: c.defaultCombo,
    })),
    overrides: { ...state.overrides },
  });
}

function assertKnownFields(obj, allowed, code, label) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) fail(code, `${label}는 객체여야 함`);
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) fail('UNKNOWN_FIELD', `알 수 없는 필드: ${k}`);
  }
}

/** 역직렬화(문자열/객체). 알 수 없는 필드·명령 참조 거부, 왕복 보장 */
export function deserializeKeymap(input) {
  let data = input;
  if (typeof input === 'string') {
    try { data = JSON.parse(input); } catch { fail('INVALID_SERIALIZATION', 'JSON 파싱 실패'); }
  }
  assertKnownFields(data, STATE_FIELDS, 'INVALID_SERIALIZATION', '상태');
  if (data.version !== SERIAL_VERSION) fail('INVALID_SERIALIZATION', `지원 버전 아님: ${data.version}`);
  if (!Array.isArray(data.commands)) fail('INVALID_SERIALIZATION', 'commands 필요');
  for (const c of data.commands) {
    assertKnownFields(c, COMMAND_FIELDS, 'INVALID_SERIALIZATION', '명령');
    for (const f of ['id', 'label', 'category']) {
      if (typeof c[f] !== 'string') fail('INVALID_SERIALIZATION', `명령 ${f} 필요`);
    }
  }
  const overrides = data.overrides ?? {};
  assertKnownFields(overrides, Object.keys(overrides), 'INVALID_SERIALIZATION', 'overrides'); // 객체 타입 검사
  const base = createKeymapState(data.commands);
  const ids = new Set(base.commands.map((c) => c.id));
  const normalized = {};
  for (const [id, v] of Object.entries(overrides)) {
    if (!ids.has(id)) fail('UNKNOWN_COMMAND', `알 수 없는 명령 참조: ${id}`);
    if (v === null) normalized[id] = null;
    else if (typeof v === 'string') normalized[id] = normalizeCombo(v);
    else fail('INVALID_SERIALIZATION', `잘못된 바인딩 값: ${id}`);
  }
  return withOverrides(base, normalized);
}
