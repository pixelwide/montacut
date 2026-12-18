// monta-playback-drop-resume-ui-prep.mjs
// DOM 의존 없는 순수 모듈: 클립 드래그 시작/드롭/취소 시 재생 상태·플레이헤드 위치 보존·복구 판정.
// 실제 플레이어 제어는 하지 않고 복구 계획만 반환한다. AI API/레시피는 OPERATIONS/applyCommand/applyRecipe 로 지시한다.

export const STATES = Object.freeze(['idle', 'dragging', 'dropped', 'cancelled']);
export const ACTIONS = Object.freeze(['resume', 'stay_paused']);
export const SCHEMA_VERSION = 1;

// 플랫폼 경계: 맥 기준. 시간 단위(초)와 반올림 차이는 normalizePosition 한 곳으로 격리한다.
export const PLATFORM = Object.freeze({
  target: 'darwin',
  timeUnit: 'seconds',
  positionBoundary: 'normalizePosition',
});

export class PlaybackDropError extends Error {
  constructor(code, message) { super(message); this.name = 'PlaybackDropError'; this.code = code; }
}
const fail = (code, message) => { throw new PlaybackDropError(code, message); };

export function normalizePosition(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    fail('INVALID_POSITION', 'position must be a non-negative finite number (seconds)');
  }
  return Math.round(value * 1e6) / 1e6;
}

export function assertSession(session) {
  if (!session || typeof session !== 'object' || Array.isArray(session)) fail('INVALID_SESSION', 'session must be an object');
  if (session.version !== SCHEMA_VERSION) fail('INVALID_VERSION', `version must be ${SCHEMA_VERSION}`);
  if (typeof session.dragId !== 'string' || !session.dragId.trim()) fail('INVALID_DRAG_ID', 'dragId must be a non-empty string');
  if (!STATES.includes(session.state)) fail('INVALID_STATE', `state must be one of ${STATES.join(', ')}`);
  if (typeof session.playing !== 'boolean') fail('INVALID_PLAYING', 'playing must be a boolean');
  const position = normalizePosition(session.position);
  let originPosition = null;
  if (session.state === 'idle') {
    if (session.wasPlaying !== null || session.originPosition !== null) {
      fail('INVALID_SNAPSHOT', 'idle session must not hold a drag snapshot');
    }
  } else {
    if (typeof session.wasPlaying !== 'boolean') fail('INVALID_SNAPSHOT', 'wasPlaying must be a boolean');
    originPosition = normalizePosition(session.originPosition);
    if (session.state === 'dragging' && session.playing) fail('INVALID_PLAYING', 'playback must be paused while dragging');
  }
  if (!Number.isInteger(session.drops) || session.drops < 0) fail('INVALID_DROPS', 'drops must be a non-negative integer');
  return {
    version: SCHEMA_VERSION, dragId: session.dragId, state: session.state,
    wasPlaying: session.wasPlaying, originPosition, playing: session.playing, position, drops: session.drops,
  };
}

export function createSession({ dragId, playing = false, position = 0 } = {}) {
  return assertSession({
    version: SCHEMA_VERSION, dragId, state: 'idle',
    wasPlaying: null, originPosition: null, playing, position: normalizePosition(position), drops: 0,
  });
}

export const OPERATIONS = Object.freeze([
  { op: 'beginDrag', summary: '드래그 시작: 재생 상태·플레이헤드 기록 후 일시정지', from: ['idle', 'dropped', 'cancelled'], to: 'dragging', params: ['playing', 'position'] },
  { op: 'seek', summary: '드래그 중 플레이헤드 이동(일시정지 유지)', from: ['dragging'], to: 'dragging', params: ['position'] },
  { op: 'completeDrop', summary: '드롭 성공: 현재 위치 유지, 드래그 전 재생 중이었으면 재개', from: ['dragging'], to: 'dropped', params: [] },
  { op: 'cancelDrag', summary: '드롭 취소: 원위치·드래그 전 재생 상태 복구', from: ['dragging'], to: 'cancelled', params: [] },
]);

export function describeOperations() {
  return OPERATIONS.map((o) => ({ ...o, from: [...o.from], params: [...o.params] }));
}

export function applyCommand(session, command) {
  const s = assertSession(session);
  if (!command || typeof command !== 'object' || Array.isArray(command)) fail('INVALID_COMMAND', 'command must be an object');
  const spec = OPERATIONS.find((o) => o.op === command.op);
  if (!spec) fail('UNKNOWN_OP', `unknown op: ${String(command.op)}`);
  if (!spec.from.includes(s.state)) {
    const code = spec.op === 'beginDrag' && s.state === 'dragging' ? 'ALREADY_DRAGGING' : 'INVALID_TRANSITION';
    fail(code, `${spec.op} not allowed from ${s.state}`);
  }
  if (spec.op === 'beginDrag') {
    if (typeof command.playing !== 'boolean') fail('INVALID_PLAYING', 'beginDrag requires boolean playing');
    const originPosition = normalizePosition(command.position);
    return assertSession({ ...s, state: 'dragging', wasPlaying: command.playing, originPosition, playing: false, position: originPosition });
  }
  if (spec.op === 'seek') {
    return assertSession({ ...s, position: normalizePosition(command.position) });
  }
  if (spec.op === 'completeDrop') {
    return assertSession({ ...s, state: 'dropped', playing: s.wasPlaying, drops: s.drops + 1 });
  }
  return assertSession({ ...s, state: 'cancelled', playing: s.wasPlaying, position: s.originPosition });
}

export function applyRecipe(session, commands) {
  if (!Array.isArray(commands)) fail('INVALID_RECIPE', 'commands must be an array');
  return commands.reduce((acc, cmd) => applyCommand(acc, cmd), session);
}

// 드롭/취소 후 플레이어에 적용할 복구 계획. 실제 seek/play 호출은 소비자 몫.
export function restorePlan(session) {
  const s = assertSession(session);
  if (s.state !== 'dropped' && s.state !== 'cancelled') fail('NOT_SETTLED', 'restorePlan requires dropped or cancelled state');
  return { action: s.playing ? 'resume' : 'stay_paused', playing: s.playing, position: s.position, restored: s.state === 'cancelled' };
}

export function serialize(session) {
  return JSON.stringify(assertSession(session));
}

export function deserialize(json) {
  if (typeof json !== 'string') fail('INVALID_SERIALIZED', 'serialized session must be a string');
  let raw;
  try { raw = JSON.parse(json); } catch { fail('INVALID_SERIALIZED', 'serialized session is not valid JSON'); }
  return assertSession(raw);
}
