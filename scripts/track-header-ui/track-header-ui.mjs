// track-header-ui.mjs — 타임라인 트랙 헤더 순수 상태/연산 모듈 (DOM 의존 없음)
// 상태 형태: { tracks: Track[] }, Track = { id, name, type, muted, solo, locked, hidden, height, color }

export const TRACK_TYPES = Object.freeze(['video', 'audio', 'text']);
export const TOGGLE_FLAGS = Object.freeze(['muted', 'solo', 'locked', 'hidden']);
export const ALLOWED_FLAGS = Object.freeze({
  video: Object.freeze(['muted', 'locked', 'hidden']),
  audio: Object.freeze(['muted', 'solo', 'locked', 'hidden']),
  text: Object.freeze(['locked', 'hidden']),
});
export const NAME_MAX = 60;
export const HEIGHT_MIN = 48;
export const HEIGHT_MAX = 200;
export const DEFAULT_HEIGHT = Object.freeze({ video: 84, audio: 64, text: 48 });
export const DEFAULT_COLOR = '#4a5568';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const FLAG_KEYS = TOGGLE_FLAGS;

const ok = (state, extra = {}) => ({ ok: true, state, ...extra });
const fail = (error, detail) => ({ ok: false, error, ...(detail ? { detail } : {}) });
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const findIndex = (state, id) => state.tracks.findIndex((t) => t.id === id);
const updateTrack = (state, id, patch) => ({
  ...state,
  tracks: state.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)),
});

function normalizeName(name) {
  if (typeof name !== 'string') return { error: 'invalid_name' };
  const trimmed = name.trim();
  if (!trimmed) return { error: 'empty_name' };
  if (trimmed.length > NAME_MAX) return { error: 'name_too_long' };
  return { name: trimmed };
}

function normalizeColor(color) {
  if (typeof color !== 'string' || !COLOR_RE.test(color)) return null;
  let hex = color.slice(1).toLowerCase();
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  return `#${hex}`;
}

function normalizeHeight(type, height) {
  if (height === undefined || height === null) return DEFAULT_HEIGHT[type];
  if (typeof height !== 'number' || !Number.isFinite(height)) return null;
  return clamp(Math.round(height), HEIGHT_MIN, HEIGHT_MAX);
}

// 트랙 생성(정규화 포함). existingIds: 중복 검사용 Set 또는 배열.
export function createTrackHeader(spec = {}, existingIds = new Set()) {
  const ids = existingIds instanceof Set ? existingIds : new Set(existingIds);
  const { id, type, name, height, color } = spec;
  if (typeof id !== 'string' || !ID_RE.test(id)) return fail('invalid_id');
  if (ids.has(id)) return fail('duplicate_id');
  if (!TRACK_TYPES.includes(type)) return fail('invalid_type');
  const nm = name === undefined ? { name: type } : normalizeName(name);
  if (nm.error) return fail(nm.error);
  const h = normalizeHeight(type, height);
  if (h === null) return fail('invalid_height');
  const c = color === undefined ? DEFAULT_COLOR : normalizeColor(color);
  if (c === null) return fail('invalid_color');
  const allowed = ALLOWED_FLAGS[type];
  const flags = {};
  for (const flag of FLAG_KEYS) {
    flags[flag] = allowed.includes(flag) && spec[flag] === true;
  }
  return { ok: true, track: { id, name: nm.name, type, ...flags, height: h, color: c } };
}

export function createState(tracks = []) {
  if (!Array.isArray(tracks)) return fail('invalid_tracks');
  const out = [];
  const ids = new Set();
  for (const spec of tracks) {
    const res = createTrackHeader(spec, ids);
    if (!res.ok) return res;
    ids.add(res.track.id);
    out.push(res.track);
  }
  return ok({ tracks: out });
}

export function addTrack(state, spec = {}) {
  const res = createTrackHeader(spec, new Set(state.tracks.map((t) => t.id)));
  if (!res.ok) return res;
  return ok({ ...state, tracks: [...state.tracks, res.track] }, { undo: { op: 'add', id: res.track.id } });
}

export function renameTrack(state, id, name) {
  const i = findIndex(state, id);
  if (i < 0) return fail('track_not_found');
  const nm = normalizeName(name);
  if (nm.error) return fail(nm.error);
  const from = state.tracks[i].name;
  if (from === nm.name) return ok(state, { undo: null });
  return ok(updateTrack(state, id, { name: nm.name }), { undo: { op: 'rename', id, from } });
}

export function toggleFlag(state, id, flag, value) {
  const i = findIndex(state, id);
  if (i < 0) return fail('track_not_found');
  if (!FLAG_KEYS.includes(flag)) return fail('unknown_flag');
  const track = state.tracks[i];
  if (!ALLOWED_FLAGS[track.type].includes(flag)) return fail('flag_not_allowed');
  const from = track[flag];
  const next = value === undefined ? !from : value === true;
  if (next === from) return ok(state, { undo: null });
  return ok(updateTrack(state, id, { [flag]: next }), { undo: { op: 'toggle', id, flag, from } });
}

export function setHeight(state, id, height) {
  const i = findIndex(state, id);
  if (i < 0) return fail('track_not_found');
  if (typeof height !== 'number' || !Number.isFinite(height)) return fail('invalid_height');
  const from = state.tracks[i].height;
  const next = clamp(Math.round(height), HEIGHT_MIN, HEIGHT_MAX);
  if (next === from) return ok(state, { undo: null });
  return ok(updateTrack(state, id, { height: next }), { undo: { op: 'height', id, from } });
}

export function setColor(state, id, color) {
  const i = findIndex(state, id);
  if (i < 0) return fail('track_not_found');
  const next = normalizeColor(color);
  if (next === null) return fail('invalid_color');
  const from = state.tracks[i].color;
  if (from === next) return ok(state, { undo: null });
  return ok(updateTrack(state, id, { color: next }), { undo: { op: 'color', id, from } });
}

// to: 'up' | 'down' | 0..len-1 인덱스
export function moveTrack(state, id, to) {
  const fromIndex = findIndex(state, id);
  if (fromIndex < 0) return fail('track_not_found');
  const last = state.tracks.length - 1;
  let toIndex;
  if (to === 'up') toIndex = Math.max(0, fromIndex - 1);
  else if (to === 'down') toIndex = Math.min(last, fromIndex + 1);
  else if (Number.isInteger(to)) {
    if (to < 0 || to > last) return fail('out_of_range');
    toIndex = to;
  } else return fail('invalid_target');
  if (toIndex === fromIndex) return ok(state, { undo: null });
  const tracks = state.tracks.slice();
  const [moved] = tracks.splice(fromIndex, 1);
  tracks.splice(toIndex, 0, moved);
  return ok({ ...state, tracks }, { undo: { op: 'move', id, fromIndex, toIndex } });
}

// 삭제 후 솔로 판정은 deriveTrackStates가 남은 트랙만으로 재계산한다(별도 정리 상태 없음).
export function removeTrack(state, id) {
  const index = findIndex(state, id);
  if (index < 0) return fail('track_not_found');
  const track = state.tracks[index];
  const tracks = state.tracks.filter((t) => t.id !== id);
  return ok({ ...state, tracks }, { undo: { op: 'remove', track: { ...track }, index } });
}

// 파생 판정: 실효 음소거, 편집/렌더 포함 여부
export function deriveTrackStates(state) {
  const soloIds = state.tracks.filter((t) => t.type === 'audio' && t.solo).map((t) => t.id);
  const soloActive = soloIds.length > 0;
  const byId = {};
  for (const t of state.tracks) {
    const effectiveMuted = t.type === 'audio' ? t.muted || (soloActive && !t.solo) : Boolean(t.muted);
    byId[t.id] = {
      id: t.id,
      effectiveMuted,
      soloActive: Boolean(t.solo),
      includedInEdit: !t.hidden && !t.locked,
      includedInRender: !t.hidden && !effectiveMuted,
    };
  }
  return { soloActive, soloIds, byId };
}

export function serializeState(state) {
  return JSON.stringify({ version: 1, tracks: state.tracks });
}

export function deserializeState(json) {
  let raw;
  try {
    raw = typeof json === 'string' ? JSON.parse(json) : json;
  } catch {
    return fail('invalid_json');
  }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.tracks)) return fail('invalid_payload');
  return createState(raw.tracks);
}

export function resetState(state) {
  const previousTracks = (state?.tracks ?? []).map((t) => ({ ...t }));
  return ok({ tracks: [] }, { undo: { op: 'reset', previousTracks } });
}

export function applyUndo(state, undo) {
  if (!undo || typeof undo !== 'object') return fail('invalid_undo');
  const { op } = undo;
  if (op === 'add') {
    if (findIndex(state, undo.id) < 0) return fail('track_not_found');
    return ok({ ...state, tracks: state.tracks.filter((t) => t.id !== undo.id) });
  }
  if (op === 'remove') {
    if (!undo.track || typeof undo.track.id !== 'string') return fail('invalid_undo');
    if (findIndex(state, undo.track.id) >= 0) return fail('duplicate_id');
    const tracks = state.tracks.slice();
    const idx = clamp(Number.isInteger(undo.index) ? undo.index : tracks.length, 0, tracks.length);
    tracks.splice(idx, 0, { ...undo.track });
    return ok({ ...state, tracks });
  }
  if (op === 'reset') {
    return createState(Array.isArray(undo.previousTracks) ? undo.previousTracks : []);
  }
  const i = findIndex(state, undo.id);
  if (i < 0) return fail('track_not_found');
  if (op === 'rename') return ok(updateTrack(state, undo.id, { name: undo.from }));
  if (op === 'toggle') {
    if (!FLAG_KEYS.includes(undo.flag)) return fail('unknown_flag');
    return ok(updateTrack(state, undo.id, { [undo.flag]: undo.from === true }));
  }
  if (op === 'height') {
    if (typeof undo.from !== 'number' || !Number.isFinite(undo.from)) return fail('invalid_undo');
    return ok(updateTrack(state, undo.id, { height: clamp(Math.round(undo.from), HEIGHT_MIN, HEIGHT_MAX) }));
  }
  if (op === 'color') {
    const from = normalizeColor(undo.from);
    if (from === null) return fail('invalid_undo');
    return ok(updateTrack(state, undo.id, { color: from }));
  }
  if (op === 'move') {
    const tracks = state.tracks.slice();
    const [moved] = tracks.splice(i, 1);
    tracks.splice(clamp(undo.fromIndex, 0, tracks.length), 0, moved);
    return ok({ ...state, tracks });
  }
  return fail('unknown_undo');
}
