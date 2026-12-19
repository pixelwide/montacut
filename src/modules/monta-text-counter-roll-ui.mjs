// DOM-free counter/roll display engine for MontaCut.
// Pure module: no DOM, no timers, no I/O.

export class CounterError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CounterError';
    this.code = code;
  }
}

const fail = (code, message) => {
  throw new CounterError(code, message);
};

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const MAX_DIGITS = 15;
const MAX_DECIMALS = 6;
const MAX_AFFIX = 32;

export const EASINGS = Object.freeze({
  linear: (t) => t,
  easeInQuad: (t) => t * t,
  easeOutQuad: (t) => 1 - (1 - t) * (1 - t),
  easeInOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2),
  easeOutCubic: (t) => 1 - (1 - t) ** 3,
  easeInOutCubic: (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
});
const EASING_NAMES = Object.keys(EASINGS);

export const DEFAULT_CONFIG = Object.freeze({
  from: 0,
  to: 100,
  digits: 0,
  separator: ',',
  decimals: 0,
  prefix: '',
  suffix: '',
  easing: 'linear',
});
const CONFIG_KEYS = Object.keys(DEFAULT_CONFIG);

function normalizeSeparator(value) {
  if (value === true) return ',';
  if (value === false || value === null || value === '') return '';
  if (typeof value !== 'string') fail('INVALID_SEPARATOR', 'separator must be boolean, string, null, or empty');
  if (value.length > 3) fail('INVALID_SEPARATOR', 'separator must be at most 3 characters');
  if (/\d/.test(value)) fail('INVALID_SEPARATOR', 'separator must not contain digits');
  return value;
}

export function normalizeConfig(input = {}) {
  if (!isPlainObject(input)) fail('INVALID_CONFIG', 'config must be a plain object');
  for (const key of Object.keys(input)) {
    if (!CONFIG_KEYS.includes(key)) fail('UNKNOWN_KEY', `unknown config key: ${key}`);
  }
  const merged = { ...DEFAULT_CONFIG, ...input };
  if (!Number.isFinite(merged.from)) fail('INVALID_FROM', 'from must be a finite number');
  if (!Number.isFinite(merged.to)) fail('INVALID_TO', 'to must be a finite number');
  if (!Number.isInteger(merged.digits) || merged.digits < 0 || merged.digits > MAX_DIGITS) {
    fail('INVALID_DIGITS', `digits must be an integer between 0 and ${MAX_DIGITS}`);
  }
  if (!Number.isInteger(merged.decimals) || merged.decimals < 0 || merged.decimals > MAX_DECIMALS) {
    fail('INVALID_DECIMALS', `decimals must be an integer between 0 and ${MAX_DECIMALS}`);
  }
  for (const key of ['prefix', 'suffix']) {
    if (typeof merged[key] !== 'string') fail('INVALID_AFFIX', `${key} must be a string`);
    if (merged[key].length > MAX_AFFIX) fail('INVALID_AFFIX', `${key} must be at most ${MAX_AFFIX} characters`);
  }
  const easing = merged.easing;
  if (typeof easing !== 'string' && typeof easing !== 'function') {
    fail('INVALID_EASING', 'easing must be a known name or a function');
  }
  if (typeof easing === 'string' && !EASING_NAMES.includes(easing)) {
    fail('INVALID_EASING', `unknown easing: ${easing}`);
  }
  return {
    from: merged.from,
    to: merged.to,
    digits: merged.digits,
    separator: normalizeSeparator(merged.separator),
    decimals: merged.decimals,
    prefix: merged.prefix,
    suffix: merged.suffix,
    easing,
  };
}

export function formatNumber(value, options = {}) {
  if (!Number.isFinite(value)) fail('INVALID_VALUE', 'value must be a finite number');
  if (!isPlainObject(options)) fail('INVALID_OPTIONS', 'options must be a plain object');
  const digits = options.digits ?? 0;
  const decimals = options.decimals ?? 0;
  const separator = normalizeSeparator(options.separator ?? ',');
  if (!Number.isInteger(digits) || digits < 0 || digits > MAX_DIGITS) {
    fail('INVALID_DIGITS', `digits must be an integer between 0 and ${MAX_DIGITS}`);
  }
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) {
    fail('INVALID_DECIMALS', `decimals must be an integer between 0 and ${MAX_DECIMALS}`);
  }
  const factor = 10 ** decimals;
  const scaled = Math.round(Math.abs(value) * factor) / factor;
  const negative = value < 0 && scaled !== 0;
  const [intPart, fracPart] = scaled.toFixed(decimals).split('.');
  const padded = intPart.padStart(digits, '0');
  const grouped = separator
    ? padded.replace(/\B(?=(\d{3})+(?!\d))/g, () => separator)
    : padded;
  const body = fracPart ? `${grouped}.${fracPart}` : grouped;
  return `${negative ? '-' : ''}${body}`;
}

export function evaluateCounter(config, progress) {
  const cfg = normalizeConfig(config);
  if (typeof progress !== 'number' || !Number.isFinite(progress)) {
    fail('INVALID_PROGRESS', 'progress must be a finite number');
  }
  const clamped = Math.min(1, Math.max(0, progress));
  const ease = typeof cfg.easing === 'function' ? cfg.easing : EASINGS[cfg.easing];
  const eased = ease(clamped);
  if (!Number.isFinite(eased)) fail('INVALID_EASING_RESULT', 'easing must return a finite number');
  const raw = cfg.from + (cfg.to - cfg.from) * eased;
  const value = Object.is(raw, -0) ? 0 : raw;
  const text = `${cfg.prefix}${formatNumber(value, cfg)}${cfg.suffix}`;
  return Object.freeze({ progress: clamped, eased, value, text });
}

export function counterText(config, progress) {
  return evaluateCounter(config, progress).text;
}

export function serializeConfig(config) {
  const cfg = normalizeConfig(config);
  let easing = cfg.easing;
  if (typeof easing === 'function') {
    const name = EASING_NAMES.find((n) => EASINGS[n] === easing);
    if (!name) fail('UNSERIALIZABLE_EASING', 'custom easing functions cannot be serialized');
    easing = name;
  }
  return JSON.stringify({
    from: cfg.from,
    to: cfg.to,
    digits: cfg.digits,
    separator: cfg.separator,
    decimals: cfg.decimals,
    prefix: cfg.prefix,
    suffix: cfg.suffix,
    easing,
  });
}

export function deserializeConfig(text) {
  if (typeof text !== 'string') fail('INVALID_JSON', 'serialized config must be a string');
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    fail('INVALID_JSON', `invalid config JSON: ${error.message}`);
  }
  return normalizeConfig(data);
}

export function sampleFrames(config, steps = 10) {
  if (!Number.isInteger(steps) || steps < 1 || steps > 1000) {
    fail('INVALID_STEPS', 'steps must be an integer between 1 and 1000');
  }
  const cfg = normalizeConfig(config);
  const frames = [];
  for (let i = 0; i <= steps; i += 1) {
    frames.push(evaluateCounter(cfg, i / steps));
  }
  return frames;
}

export function createCounter(recipe = {}) {
  const config = Object.freeze(normalizeConfig(recipe));
  return Object.freeze({
    config,
    at: (progress) => evaluateCounter(config, progress),
    text: (progress) => evaluateCounter(config, progress).text,
    serialize: () => serializeConfig(config),
  });
}
