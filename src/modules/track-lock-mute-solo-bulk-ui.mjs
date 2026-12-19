// 트랙 잠금·음소거·솔로 일괄 토글 순수 모듈 (DOM 의존 없음)
// 상태는 불변으로 다루며, 모든 변경 함수는 { state, undo }를 반환한다.
// undo는 트랙별 이전 상태를 담아 되돌리기에 그대로 쓸 수 있다.

export const STATE_VERSION = 1;
export const FIELDS = Object.freeze(['locked', 'muted', 'solo']);
export const FIELD_LABEL = Object.freeze({ locked: '잠금', muted: '음소거', solo: '솔로' });

function normalizeTrack(t) {
  if (!t || typeof t !== 'object' || typeof t.id !== 'string' || t.id === '') {
    throw new TypeError('track.id must be a non-empty string');
  }
  const { id, kind, locked, muted, solo, ...rest } = t;
  return { id, kind: kind ?? 'audio', locked: !!locked, muted: !!muted, solo: !!solo, ...rest };
}

export function createState(tracks = []) {
  if (!Array.isArray(tracks)) throw new TypeError('tracks must be an array');
  const seen = new Set();
  const normalized = tracks.map((t) => {
    const track = normalizeTrack(t);
    if (seen.has(track.id)) throw new Error(`duplicate track id: ${track.id}`);
    seen.add(track.id);
    return track;
  });
  return { version: STATE_VERSION, tracks: normalized };
}

function copyState(state) {
  return { version: STATE_VERSION, tracks: state.tracks.map((t) => ({ ...t })) };
}

function targetIds(ids) {
  if (typeof ids === 'string') return [ids];
  if (!Array.isArray(ids)) throw new TypeError('ids must be a string or array');
  return [...new Set(ids)];
}

function findTrack(state, id) {
  const track = state.tracks.find((t) => t.id === id);
  if (!track) throw new Error(`unknown track id: ${id}`);
  return track;
}

function assertField(field) {
  if (!FIELDS.includes(field)) throw new Error(`unknown field: ${field}`);
}

// 내부 핵심: 지정 트랙들의 field를 value(또는 toggle)로 바꾸고 이전 상태를 기록
function applyField(state, ids, field, mode, value) {
  assertField(field);
  const targets = targetIds(ids);
  for (const id of targets) findTrack(state, id);
  const next = copyState(state);
  const changes = [];
  for (const id of targets) {
    const track = next.tracks.find((t) => t.id === id);
    const prev = track[field];
    const nextValue = mode === 'toggle' ? !prev : !!value;
    track[field] = nextValue;
    changes.push({ id, prev });
  }
  return { state: next, undo: { field, changes } };
}

export function setLocked(state, ids, value) { return applyField(state, ids, 'locked', 'set', value); }
export function setMuted(state, ids, value) { return applyField(state, ids, 'muted', 'set', value); }
export function setSolo(state, ids, value) { return applyField(state, ids, 'solo', 'set', value); }

// 일괄 토글: 대상이 모두 켜져 있으면 전체 끄기, 아니면(혼합 포함) 전체 켜기
export function toggleField(state, ids, field) {
  assertField(field);
  const targets = targetIds(ids);
  for (const id of targets) findTrack(state, id);
  const allOn = targets.length > 0 && targets.every((id) => findTrack(state, id)[field]);
  return applyField(state, targets, field, 'set', !allOn);
}
export function toggleLocked(state, ids) { return toggleField(state, ids, 'locked'); }
export function toggleMuted(state, ids) { return toggleField(state, ids, 'muted'); }
export function toggleSolo(state, ids) { return toggleField(state, ids, 'solo'); }

// 되돌리기: undo 기록의 트랙별 이전 상태만 복원
export function applyUndo(state, undo) {
  if (!undo || typeof undo !== 'object') throw new TypeError('undo record required');
  assertField(undo.field);
  if (!Array.isArray(undo.changes)) throw new TypeError('undo.changes must be an array');
  const next = copyState(state);
  for (const change of undo.changes) {
    const track = next.tracks.find((t) => t.id === change.id);
    if (!track) throw new Error(`unknown track id: ${change.id}`);
    track[undo.field] = !!change.prev;
  }
  return next;
}

// API/레시피 명령 실행: { action, ids }
const COMMANDS = {
  lock: ['locked', 'set', true],
  unlock: ['locked', 'set', false],
  mute: ['muted', 'set', true],
  unmute: ['muted', 'set', false],
  solo: ['solo', 'set', true],
  unsolo: ['solo', 'set', false],
  toggleLock: ['locked', 'toggle'],
  toggleMute: ['muted', 'toggle'],
  toggleSolo: ['solo', 'toggle'],
};
export const COMMAND_NAMES = Object.freeze(Object.keys(COMMANDS));

export function applyCommand(state, command) {
  if (!command || typeof command !== 'object') throw new TypeError('command required');
  const entry = COMMANDS[command.action];
  if (!entry) throw new Error(`unknown action: ${command.action}`);
  const [field, mode, value] = entry;
  if (mode === 'toggle') return toggleField(state, command.ids, field);
  return applyField(state, command.ids, field, 'set', value);
}

export function applyCommands(state, commands) {
  if (!Array.isArray(commands)) throw new TypeError('commands must be an array');
  let current = state;
  const undos = [];
  for (const command of commands) {
    const result = applyCommand(current, command);
    current = result.state;
    undos.push(result.undo);
  }
  return { state: current, undos };
}

// 편집 거부 판정: 잠긴 트랙이면 ok=false
export function canEditTrack(state, id) {
  const track = findTrack(state, id);
  return track.locked ? { ok: false, reason: 'locked' } : { ok: true, reason: null };
}

export function assertEditable(state, id) {
  const result = canEditTrack(state, id);
  if (!result.ok) throw new Error(`track is ${result.reason}: ${id}`);
  return true;
}

// 혼합 상태 표시값: 'all' | 'none' | 'mixed' | 'empty'
export function fieldState(state, ids, field) {
  assertField(field);
  const targets = targetIds(ids);
  if (targets.length === 0) return 'empty';
  let on = 0;
  for (const id of targets) if (findTrack(state, id)[field]) on += 1;
  if (on === 0) return 'none';
  if (on === targets.length) return 'all';
  return 'mixed';
}

export function mixedDisplay(state, ids) {
  return {
    locked: fieldState(state, ids, 'locked'),
    muted: fieldState(state, ids, 'muted'),
    solo: fieldState(state, ids, 'solo'),
  };
}

// 재생 판정: 솔로가 하나라도 켜진 오디오 트랙이 있으면 솔로 아닌 오디오 트랙은 제외.
// 음소거된 오디오 트랙도 제외. 비오디오 트랙은 솔로/음소거의 영향을 받지 않는다.
// 솔로를 모두 해제하면 soloActive=false가 되어 자동으로 원복된다.
export function playbackState(state) {
  const audio = state.tracks.filter((t) => t.kind === 'audio');
  const soloActive = audio.some((t) => t.solo);
  const audibleIds = [];
  const excludedIds = [];
  const excluded = [];
  for (const track of state.tracks) {
    const isAudio = track.kind === 'audio';
    const reasons = [];
    if (isAudio && soloActive && !track.solo) reasons.push('not-solo');
    if (isAudio && track.muted) reasons.push('muted');
    if (reasons.length > 0) {
      excludedIds.push(track.id);
      excluded.push({ id: track.id, reasons });
    } else {
      audibleIds.push(track.id);
    }
  }
  return { soloActive, audibleIds, excludedIds, excluded };
}

export function isAudible(state, id) {
  findTrack(state, id);
  return playbackState(state).audibleIds.includes(id);
}

export function serialize(state) {
  return JSON.stringify({ version: STATE_VERSION, tracks: state.tracks.map((t) => ({ ...t })) });
}

export function deserialize(text) {
  if (typeof text !== 'string') throw new TypeError('serialized state must be a string');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('invalid JSON');
  }
  if (!data || typeof data !== 'object') throw new Error('invalid state payload');
  if (data.version !== STATE_VERSION) throw new Error(`unsupported state version: ${data.version}`);
  if (!Array.isArray(data.tracks)) throw new Error('tracks must be an array');
  return createState(data.tracks);
}
