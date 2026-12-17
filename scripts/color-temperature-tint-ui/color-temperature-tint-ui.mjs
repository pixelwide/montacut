/**
 * 몬타컷 색온도·틴트 화이트밸런스 순수 모듈 (DOM/외부 의존성 없음)
 *
 * - 색온도 2000~12000K, 틴트 -100~100 정규화(범위 밖은 클램프)
 * - 프리셋: tungsten / fluorescent / daylight / shade
 * - 6500K·틴트 0 = RGB 게인 {r:1, g:1, b:1}
 * - 직렬화: {version:1, state:{kelvin,tint,preset}} JSON 문자열
 */

export const SCHEMA_VERSION = 1;
export const MIN_KELVIN = 2000;
export const MAX_KELVIN = 12000;
export const DEFAULT_KELVIN = 6500;
export const MIN_TINT = -100;
export const MAX_TINT = 100;
export const DEFAULT_TINT = 0;
export const MIN_GAIN = 0.1;
export const MAX_GAIN = 8;

export const PRESETS = Object.freeze({
  tungsten: Object.freeze({ kelvin: 3200, tint: 0 }),
  fluorescent: Object.freeze({ kelvin: 4000, tint: 15 }),
  daylight: Object.freeze({ kelvin: 5600, tint: 0 }),
  shade: Object.freeze({ kelvin: 7500, tint: 5 }),
});
export const PRESET_NAMES = Object.freeze(Object.keys(PRESETS));
export const DEFAULT_STATE = Object.freeze({
  kelvin: DEFAULT_KELVIN,
  tint: DEFAULT_TINT,
  preset: 'custom',
});

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const isObj = (v) => v !== null && typeof v === 'object';
const round6 = (v) => Math.round(v * 1e6) / 1e6;
const isPreset = (name) =>
  typeof name === 'string' && Object.prototype.hasOwnProperty.call(PRESETS, name);

function finite(name, value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  return value;
}

function requirePreset(name) {
  if (!isPreset(name)) throw new RangeError(`unknown preset: ${String(name)}`);
  return PRESETS[name];
}

export function normalizeKelvin(value) {
  return clamp(finite('kelvin', value), MIN_KELVIN, MAX_KELVIN);
}

export function normalizeTint(value) {
  return clamp(finite('tint', value), MIN_TINT, MAX_TINT);
}

/** 상태를 정규화한다. 알 수 없는 프리셋 이름은 RangeError. */
export function createState(input = {}) {
  if (!isObj(input)) throw new TypeError('state must be an object');
  let presetName = 'custom';
  let kelvin = DEFAULT_KELVIN;
  let tint = DEFAULT_TINT;
  if (input.preset !== undefined && input.preset !== null && input.preset !== 'custom') {
    const p = requirePreset(input.preset);
    presetName = input.preset;
    kelvin = p.kelvin;
    tint = p.tint;
  }
  if (input.kelvin !== undefined) kelvin = normalizeKelvin(input.kelvin);
  if (input.tint !== undefined) tint = normalizeTint(input.tint);
  if (presetName !== 'custom') {
    const p = PRESETS[presetName];
    if (kelvin !== p.kelvin || tint !== p.tint) presetName = 'custom';
  }
  return { kelvin, tint, preset: presetName };
}

/** 프리셋 적용. 원본 상태는 변형하지 않는다. */
export function applyPreset(_state, name) {
  const p = requirePreset(name);
  return { kelvin: p.kelvin, tint: p.tint, preset: name };
}

export function setTemperature(state, kelvin) {
  const base = createState(state);
  return createState({ kelvin, tint: base.tint });
}

export function setTint(state, tint) {
  const base = createState(state);
  return createState({ kelvin: base.kelvin, tint });
}

/**
 * 색온도·틴트 -> RGB 게인 근사.
 * 기준 6500K/틴트0에서 정확히 {r:1,g:1,b:1}. 낮은 K는 R↑/B↓, 높은 K는 R↓/B↑.
 * 양수 틴트는 마젠타(R·B↑, G↓), 음수 틴트는 그린(G↑, R·B↓).
 */
export function computeGains(input = {}) {
  const state = createState(typeof input === 'number' ? { kelvin: input } : input);
  const ratio = state.kelvin / DEFAULT_KELVIN;
  const warm = Math.pow(1 / ratio, 0.35);
  const cool = Math.pow(ratio, 0.35);
  const u = state.tint / 100;
  const tintRB = 1 + 0.15 * u;
  const r = clamp(warm * tintRB, MIN_GAIN, MAX_GAIN);
  const g = clamp(1 - 0.25 * u, MIN_GAIN, MAX_GAIN);
  const b = clamp(cool * tintRB, MIN_GAIN, MAX_GAIN);
  return { r: round6(r), g: round6(g), b: round6(b) };
}

function readGains(gains) {
  if (!isObj(gains)) throw new TypeError('gains must be an object');
  return {
    r: finite('gains.r', gains.r),
    g: finite('gains.g', gains.g),
    b: finite('gains.b', gains.b),
  };
}

const channel = (value, gain) => Math.round(clamp(finite('pixel channel', value) * gain, 0, 255));

/** 픽셀 하나([r,g,b] 또는 RGBA 배열)에 게인 적용. 새 [r,g,b] 반환. */
export function applyGainsToPixel(pixel, gains) {
  if (!pixel || typeof pixel.length !== 'number' || pixel.length < 3) {
    throw new TypeError('pixel must have at least 3 channels');
  }
  const { r, g, b } = readGains(gains);
  return [channel(pixel[0], r), channel(pixel[1], g), channel(pixel[2], b)];
}

/** 픽셀 배열/타입배열에 게인 적용. 기본 RGB(3채널), {channels:4}면 알파 보존. */
export function applyGainsToPixels(pixels, gains, options = {}) {
  if (!pixels || typeof pixels.length !== 'number') {
    throw new TypeError('pixels must be array-like');
  }
  const channels = options.channels === undefined ? 3 : options.channels;
  if (channels !== 3 && channels !== 4) throw new RangeError('channels must be 3 or 4');
  if (pixels.length % channels !== 0) throw new RangeError('pixel length mismatch');
  const { r, g, b } = readGains(gains);
  const out =
    ArrayBuffer.isView(pixels) && !(pixels instanceof DataView)
      ? new pixels.constructor(pixels.length)
      : new Array(pixels.length);
  for (let i = 0; i < pixels.length; i += channels) {
    out[i] = channel(pixels[i], r);
    out[i + 1] = channel(pixels[i + 1], g);
    out[i + 2] = channel(pixels[i + 2], b);
    if (channels === 4) out[i + 3] = finite('alpha', pixels[i + 3]);
  }
  return out;
}

/** 레시피용 편의 함수: 상태 -> 게인 -> 픽셀 적용. */
export function applyWhiteBalance(pixels, state, options = {}) {
  return applyGainsToPixels(pixels, computeGains(state), options);
}

export function serializeState(state) {
  return JSON.stringify({ version: SCHEMA_VERSION, state: createState(state) });
}

export function deserializeState(json) {
  if (typeof json !== 'string') throw new TypeError('serialized state must be a string');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new SyntaxError('invalid state JSON');
  }
  if (!isObj(parsed) || parsed.version !== SCHEMA_VERSION || !isObj(parsed.state)) {
    throw new RangeError('unsupported state payload');
  }
  const raw = parsed.state;
  let preset = raw.preset;
  if (preset !== undefined && preset !== null && preset !== 'custom' && !isPreset(preset)) {
    preset = 'custom';
  }
  return createState({ kelvin: raw.kelvin, tint: raw.tint, preset });
}
