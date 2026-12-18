// 몬타컷 미리보기 재생 속도 단계(0.25~4배) 순수 모듈. DOM/타이머/플랫폼 의존 없음.
export const SCHEMA_VERSION = 1;
export const SPEED_STEPS = Object.freeze([0.25, 0.5, 1, 2, 4]);
export const REVERSE_SPEED_STEPS = Object.freeze(SPEED_STEPS.map((v) => -v));
const ALL_RATES = [...REVERSE_SPEED_STEPS, ...SPEED_STEPS];
const ACTIONS = new Set(['up', 'down', 'reset']);
const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isInt = (v) => Number.isInteger(v);
export function validateState(state) {
  if (!state || typeof state !== 'object') throw new TypeError('state must be an object');
  if (!isInt(state.timelineFrames) || state.timelineFrames < 1) {
    throw new RangeError('timelineFrames must be an integer >= 1');
  }
  if (!isFiniteNum(state.fps) || !(state.fps > 0)) throw new RangeError('fps must be a finite number > 0');
  if (!isFiniteNum(state.position) || state.position < 0 || state.position > state.timelineFrames) {
    throw new RangeError('position out of range');
  }
  if (!ALL_RATES.includes(state.rate)) throw new RangeError(`invalid rate: ${String(state.rate)}`);
  if (typeof state.pitchPreserved !== 'boolean') throw new TypeError('pitchPreserved must be a boolean');
  if (state.loopRange !== null) {
    if (!state.loopRange || typeof state.loopRange !== 'object') throw new TypeError('loopRange must be null or object');
    const { inFrame, outFrame } = state.loopRange;
    if (!isInt(inFrame) || !isInt(outFrame) || inFrame < 0 || outFrame > state.timelineFrames || inFrame >= outFrame) {
      throw new RangeError('invalid loopRange');
    }
  }
  return state;
}
const clone = (s) => ({ ...s, loopRange: s.loopRange ? { ...s.loopRange } : null });
const signOf = (rate) => (rate < 0 ? -1 : 1);
export function createState(opts = {}) {
  const s = {
    timelineFrames: opts.timelineFrames ?? 300,
    fps: opts.fps ?? 30,
    position: opts.position ?? 0,
    rate: opts.rate ?? 1,
    pitchPreserved: opts.pitchPreserved ?? true,
    loopRange: opts.loopRange ?? null,
  };
  return clone(validateState(s));
}
export function stepSpeed(state, action) {
  validateState(state);
  if (!ACTIONS.has(action)) throw new RangeError(`unknown speed action: ${String(action)}`);
  const ladder = state.rate < 0 ? REVERSE_SPEED_STEPS : SPEED_STEPS;
  const idx = ladder.indexOf(state.rate);
  let rate;
  if (action === 'reset') rate = signOf(state.rate);
  else if (action === 'up') rate = ladder[Math.min(idx + 1, ladder.length - 1)];
  else rate = ladder[Math.max(idx - 1, 0)];
  return clone({ ...state, rate });
}
export function setDirection(state, direction) {
  validateState(state);
  const dir = direction === 'forward' ? 1 : direction === 'reverse' ? -1 : direction;
  if (dir !== 1 && dir !== -1) throw new RangeError('direction must be 1, -1, forward, or reverse');
  return clone({ ...state, rate: dir * Math.abs(state.rate) });
}
export function setPitchPreserved(state, value) {
  validateState(state);
  if (typeof value !== 'boolean') throw new TypeError('value must be a boolean');
  return clone({ ...state, pitchPreserved: value });
}
function wrapInto(pos, loopRange) {
  const { inFrame, outFrame } = loopRange;
  const span = outFrame - inFrame;
  return inFrame + (((pos - inFrame) % span) + span) % span;
}
export function setLoopRange(state, inFrame, outFrame) {
  validateState(state);
  if (!isInt(inFrame) || !isInt(outFrame)) throw new RangeError('loop bounds must be integers');
  if (inFrame < 0 || outFrame > state.timelineFrames || inFrame >= outFrame) {
    throw new RangeError('invalid loopRange');
  }
  const loopRange = { inFrame, outFrame };
  return clone({ ...state, loopRange, position: wrapInto(state.position, loopRange) });
}
export function clearLoopRange(state) {
  validateState(state);
  return clone({ ...state, loopRange: null });
}
export function seek(state, frame) {
  validateState(state);
  if (!isFiniteNum(frame)) throw new RangeError('frame must be a finite number');
  const position = Math.min(Math.max(frame, 0), state.timelineFrames);
  return clone({ ...state, position });
}
export function advancePlayhead(state, elapsedSeconds) {
  validateState(state);
  if (!isFiniteNum(elapsedSeconds) || elapsedSeconds < 0) {
    throw new RangeError('elapsedSeconds must be a finite number >= 0');
  }
  const raw = state.position + state.rate * state.fps * elapsedSeconds;
  let position;
  let wrapped = false;
  let hitBoundary = false;
  let boundary = null;
  if (state.loopRange) {
    wrapped = raw < state.loopRange.inFrame || raw >= state.loopRange.outFrame;
    position = wrapInto(raw, state.loopRange);
  } else if (raw <= 0) {
    position = 0;
    hitBoundary = elapsedSeconds > 0 && state.rate < 0;
    boundary = hitBoundary ? 'start' : null;
  } else if (raw >= state.timelineFrames) {
    position = state.timelineFrames;
    hitBoundary = elapsedSeconds > 0 && state.rate > 0;
    boundary = hitBoundary ? 'end' : null;
  } else {
    position = raw;
  }
  const deltaFrames = position - state.position;
  return {
    state: clone({ ...state, position }),
    wrapped,
    hitBoundary,
    boundary,
    deltaFrames,
  };
}
export function changeSpeed(state, action, elapsedSeconds = 0) {
  validateState(state);
  const moved = advancePlayhead(state, elapsedSeconds);
  const next = stepSpeed(moved.state, action);
  return {
    state: next,
    correction: {
      fromRate: state.rate,
      toRate: next.rate,
      elapsedSeconds,
      positionBefore: state.position,
      positionAfter: next.position,
      deltaFrames: next.position - state.position,
      wrapped: moved.wrapped,
      hitBoundary: moved.hitBoundary,
    },
  };
}
export function toJSON(state) {
  validateState(state);
  return JSON.stringify({ version: SCHEMA_VERSION, ...clone(state) });
}
export function fromJSON(input) {
  let obj = input;
  if (typeof input === 'string') {
    try {
      obj = JSON.parse(input);
    } catch {
      throw new TypeError('invalid JSON');
    }
  }
  if (!obj || typeof obj !== 'object') throw new TypeError('serialized state must be an object');
  if (obj.version !== SCHEMA_VERSION) throw new RangeError(`unsupported version: ${String(obj.version)}`);
  const { version, ...rest } = obj;
  return clone(validateState(rest));
}
export function runRecipe(state, steps) {
  if (!Array.isArray(steps)) throw new TypeError('steps must be an array');
  let cur = clone(validateState(state));
  const out = [];
  for (const step of steps) {
    if (!step || typeof step !== 'object') throw new TypeError('step must be an object');
    switch (step.type) {
      case 'speed': cur = stepSpeed(cur, step.action); break;
      case 'changeSpeed': cur = changeSpeed(cur, step.action, step.deltaSeconds ?? 0).state; break;
      case 'setDirection': cur = setDirection(cur, step.direction); break;
      case 'setPitchPreserved': cur = setPitchPreserved(cur, step.value); break;
      case 'setLoopRange': cur = setLoopRange(cur, step.inFrame, step.outFrame); break;
      case 'clearLoopRange': cur = clearLoopRange(cur); break;
      case 'advance': cur = advancePlayhead(cur, step.deltaSeconds).state; break;
      case 'seek': cur = seek(cur, step.frame); break;
      default: throw new RangeError(`unknown recipe step: ${String(step.type)}`);
    }
    out.push(clone(cur));
  }
  return out;
}
