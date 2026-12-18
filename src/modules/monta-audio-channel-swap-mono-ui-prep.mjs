// Pure, DOM-free audio channel mapping (swap / mono downmix / left-right only).
// Matrix is output-major: matrix[out][in], out[j] = sum_i matrix[j][i] * in[i].
export const VERSION = 1;
export const OPS = Object.freeze(['swap', 'mono', 'left', 'right']);
const ONLY = new Set(['left', 'right']);
const OP_KEYS = new Set(['swap', 'mono', 'only']);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const bool = (v, label) => {
  if (typeof v !== 'boolean') throw new TypeError(`${label} must be a boolean`);
  return v;
};

function validateConflict(s) {
  if (s.mono && s.only !== null) throw new RangeError('conflict: mono and only cannot be combined');
  if (s.mono && s.swap) throw new RangeError('conflict: mono and swap cannot be combined');
  return s;
}

// Accepts { swap, mono, only } and returns a fresh normalized copy.
export function normalizeSettings(input = {}) {
  if (!isObj(input)) throw new TypeError('settings must be an object');
  for (const k of Object.keys(input)) if (!OP_KEYS.has(k)) throw new RangeError(`unknown setting: ${k}`);
  const swap = Object.hasOwn(input, 'swap') ? bool(input.swap, 'swap') : false;
  const mono = Object.hasOwn(input, 'mono') ? bool(input.mono, 'mono') : false;
  const only = input.only ?? null;
  if (only !== null && !ONLY.has(only)) throw new RangeError('only must be "left", "right", or null');
  return validateConflict({ swap, mono, only });
}

function opName(entry) {
  if (typeof entry === 'string') return entry;
  if (isObj(entry) && typeof entry.op === 'string') return entry.op;
  throw new TypeError('recipe op must be a string or { op }');
}

// Folds AI/recipe op descriptors into settings using the same rules.
export function resolveRecipe(ops) {
  if (!Array.isArray(ops)) throw new TypeError('recipe ops must be an array');
  const out = { swap: false, mono: false, only: null };
  for (const entry of ops) {
    const op = opName(entry);
    if (op === 'swap') out.swap = true;
    else if (op === 'mono') out.mono = true;
    else if (op === 'left' || op === 'right') {
      if (out.only !== null && out.only !== op) throw new RangeError(`conflict: only ${out.only} vs ${op}`);
      out.only = op;
    } else throw new RangeError(`unknown recipe op: ${op}`);
  }
  return normalizeSettings(out);
}

export function toRecipe(settings) {
  const s = normalizeSettings(settings);
  const ops = [];
  if (s.swap) ops.push('swap');
  if (s.mono) ops.push('mono');
  if (s.only) ops.push(s.only);
  return ops;
}

function channelCount(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new TypeError('sourceChannels must be a finite number');
  if (!Number.isInteger(n) || n < 1) throw new RangeError('sourceChannels must be a positive integer');
  return n;
}

function identity(n) {
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => (r === c ? 1 : 0)));
}

// Builds the mapping matrix. Ops order: swap first, then only-select or mono downmix.
export function buildChannelMatrix(sourceChannels, settings = {}) {
  const n = channelCount(sourceChannels);
  const s = normalizeSettings(settings);
  const hasOnly = s.only !== null;
  if ((s.swap || hasOnly) && n < 2) {
    throw new RangeError(`source with ${n} channel(s) cannot ${s.swap ? 'swap' : `use only ${s.only}`}`);
  }
  if (s.mono) {
    return { sourceChannels: n, outputChannels: 1, settings: s, matrix: [Array.from({ length: n }, () => 1 / n)] };
  }
  if (hasOnly) {
    const row = Array.from({ length: n }, () => 0);
    const sourceIndex = s.swap ? (s.only === 'left' ? 1 : 0) : (s.only === 'left' ? 0 : 1);
    row[sourceIndex] = 1;
    return { sourceChannels: n, outputChannels: 1, settings: s, matrix: [row] };
  }
  const matrix = identity(n);
  if (s.swap) {
    matrix[0][0] = 0;
    matrix[0][1] = 1;
    matrix[1][0] = 1;
    matrix[1][1] = 0;
  }
  return { sourceChannels: n, outputChannels: n, settings: s, matrix };
}

// Applies a built mapping to sample arrays (one array per source channel).
export function applyMatrix(inputChannels, built) {
  if (!Array.isArray(inputChannels) || inputChannels.length === 0) throw new TypeError('inputChannels must be a non-empty array');
  if (!isObj(built) || !Array.isArray(built.matrix)) throw new TypeError('built mapping must be an object with matrix');
  const { matrix, sourceChannels } = built;
  if (inputChannels.length !== sourceChannels) {
    throw new RangeError(`expected ${sourceChannels} input channels, got ${inputChannels.length}`);
  }
  const frames = inputChannels[0].length;
  for (const ch of inputChannels) {
    if (!ch || typeof ch.length !== 'number') throw new TypeError('each channel must be array-like');
    if (ch.length !== frames) throw new RangeError('all input channels must have the same length');
  }
  return matrix.map((row) => {
    const out = new Array(frames).fill(0);
    for (let i = 0; i < row.length; i += 1) {
      const w = row[i];
      if (w === 0) continue;
      const src = inputChannels[i];
      for (let f = 0; f < frames; f += 1) out[f] += w * src[f];
    }
    return out;
  });
}

export function serialize(settings) {
  return JSON.stringify({ version: VERSION, settings: normalizeSettings(settings) });
}

export function deserialize(text) {
  if (typeof text !== 'string') throw new TypeError('serialized settings must be a string');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new RangeError('invalid serialized settings JSON');
  }
  if (!isObj(parsed) || parsed.version !== VERSION) {
    throw new RangeError(`unsupported version: ${isObj(parsed) ? parsed.version : typeof parsed}`);
  }
  for (const k of Object.keys(parsed)) if (k !== 'version' && k !== 'settings') throw new RangeError(`unknown field: ${k}`);
  return normalizeSettings(parsed.settings);
}
