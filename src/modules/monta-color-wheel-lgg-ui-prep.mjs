// monta-color-wheel-lgg-ui-prep.mjs
// Pure Lift/Gamma/Gain color wheel model (no DOM). Shared by UI, AI API and recipes.
export const SCHEMA = 'monta-color-wheel-lgg/v1';
export const WHEELS = Object.freeze(['lift', 'gamma', 'gain']);
export const LIMITS = Object.freeze({
  angle: Object.freeze({ min: 0, max: 360 }),
  strength: Object.freeze({ min: 0, max: 100 }),
  brightness: Object.freeze({ min: -100, max: 100 }),
});
export const PRESETS = Object.freeze({
  warm: Object.freeze({
    lift: { angle: 30, strength: 20, brightness: 4 },
    gamma: { angle: 35, strength: 15, brightness: 3 },
    gain: { angle: 40, strength: 25, brightness: 5 },
  }),
  cool: Object.freeze({
    lift: { angle: 210, strength: 18, brightness: -3 },
    gamma: { angle: 215, strength: 14, brightness: -2 },
    gain: { angle: 220, strength: 22, brightness: -4 },
  }),
});
const RAD = Math.PI / 180;
const BASIS = [[1, -0.5, -0.5], [0, Math.sqrt(3) / 2, -Math.sqrt(3) / 2]];
const ZERO = Object.freeze({ angle: 0, strength: 0, brightness: 0 });
const round = (x) => Math.round(x * 1e6) / 1e6;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
function assertNum(v, name) {
  if (!isNum(v)) throw new TypeError(`${name} must be a finite number (got ${v})`);
}
function assertRange(v, name, { min, max }) {
  assertNum(v, name);
  if (v < min || v > max) throw new RangeError(`${name} out of range [${min}, ${max}]: ${v}`);
  return v;
}
function assertWheelName(wheel) {
  if (!WHEELS.includes(wheel)) throw new RangeError(`unknown wheel: ${wheel}`);
}
export function normalizeAngle(a) {
  assertNum(a, 'angle');
  const n = ((a % 360) + 360) % 360;
  return n === 0 ? 0 : n;
}
export function clampWheel(wheel = {}) {
  const angle = wheel.angle ?? 0;
  const strength = wheel.strength ?? 0;
  const brightness = wheel.brightness ?? 0;
  assertNum(angle, 'angle');
  assertNum(strength, 'strength');
  assertNum(brightness, 'brightness');
  const clamp = (v, { min, max }) => Math.min(max, Math.max(min, v));
  return {
    angle: normalizeAngle(angle),
    strength: clamp(strength, LIMITS.strength),
    brightness: clamp(brightness, LIMITS.brightness),
  };
}
export function validateWheel(wheel, label = 'wheel') {
  if (!wheel || typeof wheel !== 'object' || Array.isArray(wheel)) throw new TypeError(`${label} must be an object`);
  for (const k of ['angle', 'strength', 'brightness']) assertNum(wheel[k], `${label}.${k}`);
  assertRange(wheel.angle, `${label}.angle`, LIMITS.angle);
  assertRange(wheel.strength, `${label}.strength`, LIMITS.strength);
  assertRange(wheel.brightness, `${label}.brightness`, LIMITS.brightness);
  return { angle: normalizeAngle(wheel.angle), strength: wheel.strength, brightness: wheel.brightness };
}
export function createState() {
  const state = {};
  for (const w of WHEELS) state[w] = { ...ZERO };
  return state;
}
export function validateState(state, label = 'state') {
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new TypeError(`${label} must be an object`);
  for (const k of Object.keys(state)) if (!WHEELS.includes(k)) throw new TypeError(`${label}: unknown wheel ${k}`);
  const out = {};
  for (const w of WHEELS) {
    if (!(w in state)) throw new TypeError(`${label}: missing wheel ${w}`);
    out[w] = validateWheel(state[w], `${label}.${w}`);
  }
  return out;
}
export function serializeState(state) {
  return JSON.stringify({ schema: SCHEMA, wheels: validateState(state) });
}
export function deserializeState(json) {
  if (typeof json !== 'string') throw new TypeError('serialized state must be a string');
  let data;
  try { data = JSON.parse(json); } catch { throw new TypeError('invalid state JSON'); }
  if (!data || data.schema !== SCHEMA) throw new TypeError(`unsupported schema: ${data?.schema}`);
  return validateState(data.wheels);
}
export function wheelToRgb(wheel) {
  const w = validateWheel(wheel);
  const a = w.angle * RAD;
  const m = w.strength / 100;
  const t = w.brightness / 100;
  const third = (2 * Math.PI) / 3;
  return {
    r: t + m * Math.cos(a),
    g: t + m * Math.cos(a - third),
    b: t + m * Math.cos(a + third),
  };
}
export function rgbToWheel(rgb) {
  if (!rgb || typeof rgb !== 'object' || Array.isArray(rgb)) throw new TypeError('rgb must be an object');
  for (const k of ['r', 'g', 'b']) assertRange(rgb[k], `rgb.${k}`, { min: -2, max: 2 });
  const c = [rgb.r, rgb.g, rgb.b];
  const t = (c[0] + c[1] + c[2]) / 3;
  const d = c.map((v) => v - t);
  const [u, v] = BASIS.map((row) => d[0] * row[0] + d[1] * row[1] + d[2] * row[2]);
  const m = Math.hypot(u, v) / 1.5;
  const angle = m < 1e-12 ? 0 : normalizeAngle(round(Math.atan2(v, u) / RAD));
  return {
    angle,
    strength: Math.min(100, Math.max(0, round(m * 100))),
    brightness: Math.min(100, Math.max(-100, round(t * 100))),
  };
}
export function copyWheel(state, wheel) {
  const s = validateState(state);
  assertWheelName(wheel);
  return JSON.stringify({ schema: SCHEMA, wheel, values: s[wheel] });
}
export function pasteWheel(state, wheel, payload) {
  const s = validateState(state);
  assertWheelName(wheel);
  if (typeof payload !== 'string') throw new TypeError('clipboard payload must be a string');
  let data;
  try { data = JSON.parse(payload); } catch { throw new TypeError('invalid clipboard JSON'); }
  if (!data || data.schema !== SCHEMA) throw new TypeError(`unsupported schema: ${data?.schema}`);
  return { ...s, [wheel]: validateWheel(data.values, `clipboard.${wheel}`) };
}
export function applyPreset(state, name) {
  validateState(state);
  if (!Object.hasOwn(PRESETS, name)) throw new RangeError(`unknown preset: ${name}`);
  const out = {};
  for (const w of WHEELS) out[w] = validateWheel(PRESETS[name][w], `preset.${name}.${w}`);
  return out;
}
function pickWheelPatch(command) {
  const patch = {};
  for (const k of ['angle', 'strength', 'brightness']) if (k in command) patch[k] = command[k];
  return patch;
}
export function runCommand(state, command, clipboard = null) {
  const s = validateState(state);
  if (!command || typeof command !== 'object' || Array.isArray(command)) throw new TypeError('command must be an object');
  switch (command.op) {
    case 'reset':
      if (command.wheel === undefined) return { state: createState(), clipboard: null };
      assertWheelName(command.wheel);
      return { state: { ...s, [command.wheel]: { ...ZERO } }, clipboard: null };
    case 'set': {
      assertWheelName(command.wheel);
      const merged = { ...s[command.wheel], ...pickWheelPatch(command) };
      return { state: { ...s, [command.wheel]: validateWheel(merged, command.wheel) }, clipboard: null };
    }
    case 'preset':
      return { state: applyPreset(s, command.name), clipboard: null };
    case 'copy':
      return { state: s, clipboard: copyWheel(s, command.wheel) };
    case 'paste': {
      assertWheelName(command.wheel);
      const payload = command.payload ?? clipboard;
      if (payload == null) throw new TypeError('paste requires payload or clipboard');
      return { state: pasteWheel(s, command.wheel, payload), clipboard: null };
    }
    default:
      throw new RangeError(`unknown command op: ${command.op}`);
  }
}
