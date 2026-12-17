// monta-cut clip flip/rotate UI state module (pure, DOM-free)
// 상태: { flipX: boolean, flipY: boolean, rotation: 0|90|180|270 }

export const ROTATIONS = Object.freeze([0, 90, 180, 270]);
export const COMMANDS = Object.freeze({
  FLIP_X: 'flipX',
  FLIP_Y: 'flipY',
  ROTATE_CW: 'rotateCW',
  ROTATE_CCW: 'rotateCCW',
});
const SCHEMA_VERSION = 1;

/** 회전값을 0/90/180/270으로 정규화. 90의 배수(음수·360 초과 포함)만 허용. */
export function normalizeRotation(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`rotation must be a finite number: ${String(value)}`);
  }
  if (!Number.isInteger(value) || value % 90 !== 0) {
    throw new RangeError(`rotation must be a multiple of 90: ${value}`);
  }
  return ((value % 360) + 360) % 360;
}

/** 상태 정규화: 누락 필드는 기본값(false/0), 타입이 틀리면 예외. */
export function normalizeState(state = {}) {
  if (state === null || typeof state !== 'object' || Array.isArray(state)) {
    throw new TypeError('state must be a plain object');
  }
  const { flipX = false, flipY = false, rotation = 0 } = state;
  if (typeof flipX !== 'boolean' || typeof flipY !== 'boolean') {
    throw new TypeError('flipX/flipY must be boolean');
  }
  return Object.freeze({ flipX, flipY, rotation: normalizeRotation(rotation) });
}

export function createState(initial = {}) {
  return normalizeState(initial);
}

/** 축('x'|'y') 반전 토글. */
export function toggleFlip(state, axis) {
  const s = normalizeState(state);
  if (axis === 'x') return Object.freeze({ ...s, flipX: !s.flipX });
  if (axis === 'y') return Object.freeze({ ...s, flipY: !s.flipY });
  throw new RangeError(`unknown flip axis: ${String(axis)}`);
}

/** 시계방향(delta>0)/반시계방향(delta<0) 회전. 90의 배수만 허용. */
export function rotate(state, delta = 90) {
  const s = normalizeState(state);
  if (typeof delta !== 'number' || !Number.isFinite(delta) || !Number.isInteger(delta) || delta % 90 !== 0) {
    throw new RangeError(`rotation delta must be a multiple of 90: ${String(delta)}`);
  }
  return Object.freeze({ ...s, rotation: normalizeRotation(s.rotation + delta) });
}

/** 명령 이름으로 상태 전이 적용. 알 수 없는 명령은 예외. */
export function applyCommand(state, command) {
  const s = normalizeState(state);
  switch (command) {
    case COMMANDS.FLIP_X: return toggleFlip(s, 'x');
    case COMMANDS.FLIP_Y: return toggleFlip(s, 'y');
    case COMMANDS.ROTATE_CW: return rotate(s, 90);
    case COMMANDS.ROTATE_CCW: return rotate(s, -90);
    default:
      throw new RangeError(`unknown command: ${String(command)}`);
  }
}

/** 명령 목록을 순서대로 적용. */
export function applyCommands(state, commands) {
  if (!Array.isArray(commands)) throw new TypeError('commands must be an array');
  return commands.reduce((acc, cmd) => applyCommand(acc, cmd), normalizeState(state));
}

function assertSize(size) {
  if (size === null || typeof size !== 'object') throw new TypeError('size must be {width, height}');
  const { width, height } = size;
  if (typeof width !== 'number' || typeof height !== 'number' ||
      !Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0) {
    throw new RangeError(`width/height must be non-negative finite numbers: ${width}x${height}`);
  }
  return { width, height };
}

/** 회전 후 표시 크기 계산. 90/270은 가로·세로 교환, 반전은 크기 불변. */
export function getDisplaySize(size, rotation = 0) {
  const { width, height } = assertSize(size);
  const r = normalizeRotation(rotation);
  return r === 90 || r === 270 ? { width: height, height: width } : { width, height };
}

/** 상태 기반 표시 크기 계산(반전은 크기에 영향 없음). */
export function getStateDisplaySize(state, size) {
  const s = normalizeState(state);
  return getDisplaySize(size, s.rotation);
}

/** 직렬화 가능한 평면 객체로 변환. */
export function serializeState(state) {
  const s = normalizeState(state);
  return { version: SCHEMA_VERSION, flipX: s.flipX, flipY: s.flipY, rotation: s.rotation };
}

/** 객체 또는 JSON 문자열에서 상태 복원. 버전 불일치·형식 오류는 예외. */
export function deserializeState(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch (err) {
      throw new SyntaxError(`invalid state JSON: ${err.message}`);
    }
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('serialized state must be an object or JSON string');
  }
  if (data.version !== undefined && data.version !== SCHEMA_VERSION) {
    throw new RangeError(`unsupported state version: ${String(data.version)}`);
  }
  return normalizeState(data);
}
