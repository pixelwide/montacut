export const DEFAULT_CONFIG = Object.freeze({
  edgeWidth: 48, maxSpeed: 800, pixelsPerSecond: 100, trackHeight: 32,
});

const fail = (msg) => { throw new RangeError(msg); };
const finite = (v, name) => (typeof v === 'number' && Number.isFinite(v)) ? v : fail(`${name} must be finite`);
const positive = (v, name) => { finite(v, name); if (v <= 0) fail(`${name} must be > 0`); return v; };
const nonNegative = (v, name) => { finite(v, name); if (v < 0) fail(`${name} must be >= 0`); return v; };
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function normalizeConfig(config = {}) {
  if (!config || typeof config !== 'object') fail('config must be an object');
  const c = { ...DEFAULT_CONFIG, ...config };
  return {
    edgeWidth: positive(c.edgeWidth, 'edgeWidth'), maxSpeed: nonNegative(c.maxSpeed, 'maxSpeed'),
    pixelsPerSecond: positive(c.pixelsPerSecond, 'pixelsPerSecond'),
    trackHeight: positive(c.trackHeight, 'trackHeight'),
  };
}

function normalizeViewport(viewport) {
  if (!viewport || typeof viewport !== 'object') fail('viewport required');
  return { width: positive(viewport.width, 'viewport.width'), height: positive(viewport.height, 'viewport.height') };
}

function normalizeScroll(scroll = {}) {
  if (!scroll || typeof scroll !== 'object') fail('scroll required');
  const maxX = nonNegative(scroll.maxX ?? 0, 'scroll.maxX');
  const maxY = nonNegative(scroll.maxY ?? 0, 'scroll.maxY');
  const x = finite(scroll.x ?? 0, 'scroll.x');
  const y = finite(scroll.y ?? 0, 'scroll.y');
  if (x < 0 || x > maxX) fail('scroll.x out of range');
  if (y < 0 || y > maxY) fail('scroll.y out of range');
  return { x, y, maxX, maxY };
}

export function createState({ config, viewport, scroll, drag } = {}) {
  const cfg = normalizeConfig(config);
  const vp = normalizeViewport(viewport);
  const sc = normalizeScroll(scroll);
  if (!drag || typeof drag !== 'object') fail('drag required');
  const time = nonNegative(drag.time, 'drag.time');
  const track = nonNegative(drag.track, 'drag.track');
  return {
    config: cfg, viewport: vp, scroll: sc,
    drag: { active: drag.active !== false, time, track, origin: { time, track, scrollX: sc.x, scrollY: sc.y } },
  };
}

function axisEdge(pos, size, edgeWidth, maxSpeed) {
  const leftDepth = pos < edgeWidth ? Math.min(edgeWidth, edgeWidth - pos) : 0;
  const rightDepth = pos > size - edgeWidth ? Math.min(edgeWidth, pos - (size - edgeWidth)) : 0;
  let dir = 'none';
  let depth = 0;
  if (leftDepth > 0 && rightDepth > 0) {
    if (pos < size / 2) { dir = 'start'; depth = leftDepth; }
    else { dir = 'end'; depth = rightDepth; }
  } else if (leftDepth > 0) { dir = 'start'; depth = leftDepth; }
  else if (rightDepth > 0) { dir = 'end'; depth = rightDepth; }
  const speed = maxSpeed * (depth / edgeWidth);
  return { dir, speed: dir === 'start' ? -speed : dir === 'end' ? speed : 0 };
}

export function edgeVelocity({ pointerX, pointerY, viewport, config } = {}) {
  const vp = normalizeViewport(viewport);
  const cfg = normalizeConfig(config);
  const px = finite(pointerX, 'pointerX');
  const py = finite(pointerY, 'pointerY');
  const h = axisEdge(px, vp.width, cfg.edgeWidth, cfg.maxSpeed);
  const v = axisEdge(py, vp.height, cfg.edgeWidth, cfg.maxSpeed);
  return {
    vx: h.speed, vy: v.speed,
    directions: {
      horizontal: h.dir === 'start' ? 'left' : h.dir === 'end' ? 'right' : 'none',
      vertical: v.dir === 'start' ? 'up' : v.dir === 'end' ? 'down' : 'none',
    },
  };
}

export function step(state, { pointerX, pointerY, dtMs } = {}) {
  if (!state || typeof state !== 'object') fail('state required');
  const dt = nonNegative(dtMs, 'dtMs');
  const vel = edgeVelocity({ pointerX, pointerY, viewport: state.viewport, config: state.config });
  const s = state.scroll;
  const nx = clamp(s.x + (vel.vx * dt) / 1000, 0, s.maxX);
  const ny = clamp(s.y + (vel.vy * dt) / 1000, 0, s.maxY);
  const dx = nx - s.x;
  const dy = ny - s.y;
  const stopped = { x: vel.vx !== 0 && dx === 0, y: vel.vy !== 0 && dy === 0 };
  const next = { ...state, scroll: { ...s, x: nx, y: ny } };
  if (!state.drag.active || (dx === 0 && dy === 0)) {
    return { state: next, command: null, stopped };
  }
  const deltaTime = dx / state.config.pixelsPerSecond;
  const deltaTrack = dy / state.config.trackHeight;
  const time = Math.max(0, state.drag.time + deltaTime);
  const track = Math.max(0, state.drag.track + deltaTrack);
  next.drag = { ...state.drag, time, track };
  return {
    state: next, stopped,
    command: {
      type: 'drag-adjust', time, track, deltaTime, deltaTrack,
      scrollX: nx, scrollY: ny, directions: vel.directions,
    },
  };
}

export function cancelDrag(state) {
  if (!state || typeof state !== 'object' || !state.drag) fail('state required');
  const { origin } = state.drag;
  const next = {
    ...state,
    scroll: { ...state.scroll, x: origin.scrollX, y: origin.scrollY },
    drag: { ...state.drag, active: false, time: origin.time, track: origin.track },
  };
  return {
    state: next,
    command: {
      type: 'drag-restore', time: origin.time, track: origin.track,
      scrollX: origin.scrollX, scrollY: origin.scrollY,
    },
  };
}

export function serializeState(state) {
  return JSON.stringify(state);
}

export function deserializeState(json) {
  let raw;
  try { raw = JSON.parse(json); } catch { fail('invalid state json'); }
  if (!raw || typeof raw !== 'object') fail('invalid state');
  const base = createState({ config: raw.config, viewport: raw.viewport, scroll: raw.scroll, drag: raw.drag });
  const o = raw.drag && raw.drag.origin;
  if (!o || typeof o !== 'object') return base;
  const origin = {
    time: nonNegative(o.time, 'origin.time'),
    track: nonNegative(o.track, 'origin.track'),
    scrollX: finite(o.scrollX, 'origin.scrollX'),
    scrollY: finite(o.scrollY, 'origin.scrollY'),
  };
  if (origin.scrollX < 0 || origin.scrollX > base.scroll.maxX) fail('origin.scrollX out of range');
  if (origin.scrollY < 0 || origin.scrollY > base.scroll.maxY) fail('origin.scrollY out of range');
  return { ...base, drag: { ...base.drag, origin } };
}

export function run(state, instruction) {
  if (!instruction || typeof instruction !== 'object') fail('instruction required');
  switch (instruction.op) {
    case 'step':
      return step(state, instruction);
    case 'cancel':
      return cancelDrag(state);
    case 'edge':
      return {
        state, command: null,
        velocity: edgeVelocity({
          pointerX: instruction.pointerX, pointerY: instruction.pointerY,
          viewport: state.viewport, config: state.config,
        }),
      };
    case 'serialize':
      return { state, command: null, json: serializeState(state) };
    default:
      fail(`unknown op: ${instruction.op}`);
  }
}

export function runRecipe(state, instructions) {
  if (!Array.isArray(instructions)) fail('instructions must be an array');
  const commands = [];
  let current = state;
  for (const instruction of instructions) {
    const result = run(current, instruction);
    current = result.state;
    if (result.command) commands.push(result.command);
  }
  return { state: current, commands };
}
