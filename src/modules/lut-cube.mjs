// @ts-nocheck
/**
 * Standard .cube LUT parser, lock/verify helpers, preview pixel application,
 * and shared UI/API/MCP/recipe command helpers.
 *
 * Pure ESM with no Node-only imports so the same module runs in the browser
 * preview UI, Node tests, and API/recipe callers.
 */

export const LUT_CUBE_ERROR_CODES = Object.freeze({
  EMPTY_FILE: 'LUT_EMPTY_FILE',
  INVALID_ENCODING: 'LUT_INVALID_ENCODING',
  MISSING_SIZE: 'LUT_MISSING_SIZE',
  AMBIGUOUS_DIMENSION: 'LUT_AMBIGUOUS_DIMENSION',
  INVALID_SIZE: 'LUT_INVALID_SIZE',
  INVALID_DOMAIN: 'LUT_INVALID_DOMAIN',
  INVALID_HEADER: 'LUT_INVALID_HEADER',
  INVALID_DATA: 'LUT_INVALID_DATA',
  ENTRY_COUNT_MISMATCH: 'LUT_ENTRY_COUNT_MISMATCH',
  LOCK_HASH_MISMATCH: 'LUT_LOCK_HASH_MISMATCH',
  INVALID_STRENGTH: 'LUT_INVALID_STRENGTH',
});

export class LutCubeError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'LutCubeError';
    this.code = code;
    this.details = details;
  }
}

const CUBE_NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Synchronous SHA-256 (lowercase hex) usable in browser and Node. */
export function sha256Hex(input) {
  let bytes;
  if (typeof input === 'string') bytes = new TextEncoder().encode(input);
  else if (input instanceof Uint8Array) bytes = input;
  else if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
  else if (ArrayBuffer.isView(input)) bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  else throw new TypeError('sha256Hex expects string, Uint8Array, ArrayBuffer or ArrayBufferView');
  const bitLen = BigInt(bytes.length) * 8n;
  const paddedLen = ((bytes.length + 9 + 63) >> 6) << 6;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  for (let i = 0; i < 8; i += 1) padded[paddedLen - 1 - i] = Number((bitLen >> BigInt(i * 8)) & 0xffn);
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i += 1) {
      const j = off + i * 4;
      w[i] = ((padded[j] << 24) | (padded[j + 1] << 16) | (padded[j + 2] << 8) | padded[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  return Array.from(h, (v) => v.toString(16).padStart(8, '0')).join('');
}

function decodeCubeText(input) {
  if (typeof input === 'string') return input;
  if (input instanceof Uint8Array || input instanceof ArrayBuffer || ArrayBuffer.isView(input)) {
    const bytes = input instanceof Uint8Array
      ? input
      : input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new LutCubeError(LUT_CUBE_ERROR_CODES.INVALID_ENCODING, 'LUT file is not valid UTF-8 text');
    }
  }
  throw new LutCubeError(LUT_CUBE_ERROR_CODES.INVALID_ENCODING, 'LUT input must be UTF-8 text or bytes');
}

function parseFiniteNumber(token, lineNo, field) {
  if (!CUBE_NUMBER_RE.test(token)) {
    throw new LutCubeError(
      LUT_CUBE_ERROR_CODES.INVALID_DATA,
      `Invalid number "${token}" on line ${lineNo}`,
      { line: lineNo, field, token },
    );
  }
  const value = Number(token);
  if (!Number.isFinite(value)) {
    throw new LutCubeError(
      LUT_CUBE_ERROR_CODES.INVALID_DATA,
      `Non-finite number "${token}" on line ${lineNo}`,
      { line: lineNo, field, token },
    );
  }
  return value;
}

/** Parse a standard 1D or 3D Adobe .cube LUT with structured errors. */
export function parseCube(input) {
  const text = decodeCubeText(input);
  if (text.trim().length === 0) {
    throw new LutCubeError(LUT_CUBE_ERROR_CODES.EMPTY_FILE, 'LUT file is empty');
  }
  let dimension = 0;
  let size = 0;
  let title = '';
  let domainMin = [0, 0, 0];
  let domainMax = [1, 1, 1];
  let seenMin = false;
  let seenMax = false;
  let sawData = false;
  const values = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    let line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith('#')) continue;
    const hashAt = line.indexOf('#');
    if (hashAt >= 0) line = line.slice(0, hashAt).trim();
    if (!line) continue;

    const upper = line.toUpperCase();
    if (upper.startsWith('TITLE')) {
      if (sawData) {
        throw new LutCubeError(LUT_CUBE_ERROR_CODES.INVALID_HEADER, `TITLE after LUT data on line ${lineNo}`, { line: lineNo });
      }
      if (!/^TITLE(?:\s|$)/i.test(line)) {
        throw new LutCubeError(LUT_CUBE_ERROR_CODES.INVALID_HEADER, `Malformed TITLE on line ${lineNo}`, { line: lineNo });
      }
      const raw = line.replace(/^TITLE\s*/i, '').trim();
      title = raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2 ? raw.slice(1, -1) : raw;
      continue;
    }
    const sizeMatch = line.match(/^(LUT_1D_SIZE|LUT_3D_SIZE)\s+(.+)$/i);
    if (sizeMatch) {
      if (sawData) {
        throw new LutCubeError(LUT_CUBE_ERROR_CODES.INVALID_HEADER, `LUT size header after data on line ${lineNo}`, { line: lineNo });
      }
      const nextDimension = sizeMatch[1].toUpperCase() === 'LUT_1D_SIZE' ? 1 : 3;
      if (dimension !== 0 && dimension !== nextDimension) {
        throw new LutCubeError(LUT_CUBE_ERROR_CODES.AMBIGUOUS_DIMENSION, 'LUT declares both 1D and 3D sizes', { line: lineNo });
      }
      const rawSize = sizeMatch[2].trim();
      if (!/^\d+$/.test(rawSize)) {
        throw new LutCubeError(LUT_CUBE_ERROR_CODES.INVALID_SIZE, `Invalid LUT size "${rawSize}" on line ${lineNo}`, { line: lineNo });
      }
      const parsedSize = Number(rawSize);
      if (!Number.isSafeInteger(parsedSize)) {
        throw new LutCubeError(LUT_CUBE_ERROR_CODES.INVALID_SIZE, `Invalid LUT size "${rawSize}" on line ${lineNo}`, { line: lineNo });
      }
      if (dimension === nextDimension && size !== 0 && size !== parsedSize) {
        throw new LutCubeError(LUT_CUBE_ERROR_CODES.INVALID_SIZE, 'Conflicting duplicate LUT size headers', { line: lineNo });
      }
      dimension = nextDimension;
      size = parsedSize;
      continue;
    }
    const domainMatch = line.match(/^(DOMAIN_MIN|DOMAIN_MAX)\s+(.+)$/i);
    if (domainMatch) {
      if (sawData) {
        throw new LutCubeError(LUT_CUBE_ERROR_CODES.INVALID_HEADER, `Domain header after data on line ${lineNo}`, { line: lineNo });
      }
      const tokens = domainMatch[2].trim().split(/\s+/);
      if (tokens.length !== 3) {
        throw new LutCubeError(LUT_CUBE_ERROR_CODES.INVALID_DOMAIN, `Domain needs 3 values on line ${lineNo}`, { line: lineNo });
      }
      const vals = tokens.map((tok) => parseFiniteNumber(tok, lineNo, 'DOMAIN'));
      if (domainMatch[1].toUpperCase() === 'DOMAIN_MIN') {
        domainMin = vals;
        seenMin = true;
      } else {
        domainMax = vals;
        seenMax = true;
      }
      continue;
    }
    if (/^[A-Za-z_]/.test(line)) {
      throw new LutCubeError(
        LUT_CUBE_ERROR_CODES.INVALID_HEADER,
        `Unknown LUT header "${line}" on line ${lineNo}`,
        { line: lineNo },
      );
    }
    const tokens = line.split(/\s+/);
    if (tokens.length !== 3) {
      throw new LutCubeError(
        LUT_CUBE_ERROR_CODES.INVALID_DATA,
        `LUT data row must contain 3 values on line ${lineNo}`,
        { line: lineNo, tokens: tokens.length },
      );
    }
    const row = tokens.map((tok) => parseFiniteNumber(tok, lineNo, 'DATA'));
    values.push(row[0], row[1], row[2]);
    sawData = true;
  }

  if (dimension === 0 || size === 0) {
    throw new LutCubeError(LUT_CUBE_ERROR_CODES.MISSING_SIZE, 'LUT size header (LUT_1D_SIZE or LUT_3D_SIZE) is required');
  }
  if (dimension === 3 && (size < 2 || size > 256)) {
    throw new LutCubeError(LUT_CUBE_ERROR_CODES.INVALID_SIZE, `3D LUT size must be between 2 and 256 (got ${size})`, { size });
  }
  if (dimension === 1 && (size < 2 || size > 65536)) {
    throw new LutCubeError(LUT_CUBE_ERROR_CODES.INVALID_SIZE, `1D LUT size must be between 2 and 65536 (got ${size})`, { size });
  }
  for (let c = 0; c < 3; c += 1) {
    if (!Number.isFinite(domainMin[c]) || !Number.isFinite(domainMax[c]) || !(domainMax[c] > domainMin[c])) {
      throw new LutCubeError(
        LUT_CUBE_ERROR_CODES.INVALID_DOMAIN,
        `DOMAIN_MAX must be greater than DOMAIN_MIN for channel ${c}`,
        { channel: c, domainMin, domainMax },
      );
    }
  }
  const expectedEntries = dimension === 3 ? size * size * size : size;
  const actualEntries = values.length / 3;
  if (actualEntries !== expectedEntries) {
    throw new LutCubeError(
      LUT_CUBE_ERROR_CODES.ENTRY_COUNT_MISMATCH,
      `LUT expected ${expectedEntries} entries but found ${actualEntries}`,
      { dimension, size, expectedEntries, actualEntries },
    );
  }
  return {
    dimension,
    size,
    title,
    domainMin,
    domainMax,
    data: Float64Array.from(values),
    entryCount: expectedEntries,
    hasDomainMin: seenMin,
    hasDomainMax: seenMax,
  };
}

export function cubeHash(input) {
  return sha256Hex(input);
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function float64BitsHex(value) {
  const bytes = new ArrayBuffer(8);
  const view = new DataView(bytes);
  view.setFloat64(0, value, false);
  return view.getBigUint64(0, false).toString(16).padStart(16, '0');
}

function sampleLut(cube, r, g, b) {
  const { dimension, size, data, domainMin, domainMax } = cube;
  const tr = clamp01((r - domainMin[0]) / (domainMax[0] - domainMin[0]));
  const tg = clamp01((g - domainMin[1]) / (domainMax[1] - domainMin[1]));
  const tb = clamp01((b - domainMin[2]) / (domainMax[2] - domainMin[2]));
  if (dimension === 1) {
    const sampleChannel = (t, channel) => {
      const pos = t * (size - 1);
      const i0 = Math.floor(pos);
      const i1 = Math.min(size - 1, i0 + 1);
      const f = pos - i0;
      const v0 = data[i0 * 3 + channel];
      const v1 = data[i1 * 3 + channel];
      return v0 + (v1 - v0) * f;
    };
    return [sampleChannel(tr, 0), sampleChannel(tg, 1), sampleChannel(tb, 2)];
  }
  const pr = tr * (size - 1);
  const pg = tg * (size - 1);
  const pb = tb * (size - 1);
  const r0 = Math.min(size - 1, Math.floor(pr));
  const g0 = Math.min(size - 1, Math.floor(pg));
  const b0 = Math.min(size - 1, Math.floor(pb));
  const r1 = Math.min(size - 1, r0 + 1);
  const g1 = Math.min(size - 1, g0 + 1);
  const b1 = Math.min(size - 1, b0 + 1);
  const fr = pr - r0;
  const fg = pg - g0;
  const fb = pb - b0;
  const idx = (ri, gi, bi) => (ri + gi * size + bi * size * size) * 3;
  const out = [0, 0, 0];
  for (let c = 0; c < 3; c += 1) {
    const c000 = data[idx(r0, g0, b0) + c];
    const c100 = data[idx(r1, g0, b0) + c];
    const c010 = data[idx(r0, g1, b0) + c];
    const c110 = data[idx(r1, g1, b0) + c];
    const c001 = data[idx(r0, g0, b1) + c];
    const c101 = data[idx(r1, g0, b1) + c];
    const c011 = data[idx(r0, g1, b1) + c];
    const c111 = data[idx(r1, g1, b1) + c];
    const c00 = c000 + (c100 - c000) * fr;
    const c10 = c010 + (c110 - c010) * fr;
    const c01 = c001 + (c101 - c001) * fr;
    const c11 = c011 + (c111 - c011) * fr;
    const c0 = c00 + (c10 - c00) * fg;
    const c1 = c01 + (c11 - c01) * fg;
    out[c] = c0 + (c1 - c0) * fb;
  }
  return out;
}

export function normalizeLutStrength(value, fallback = 1) {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : fallback;
  if (!Number.isFinite(n)) {
    throw new LutCubeError(LUT_CUBE_ERROR_CODES.INVALID_STRENGTH, `Invalid LUT strength "${String(value)}"`);
  }
  return Math.max(0, Math.min(1, n));
}

export function getLutStrength(params = {}, fallback = 1) {
  const raw = params.strength ?? params.mix ?? fallback;
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;
}

export function getLutHash(params = {}) {
  const raw = params.hash ?? params.lutHash ?? params.sha256 ?? '';
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

export function getLutCubeText(params = {}) {
  const raw = params.cube ?? params.lutCube ?? params.data ?? '';
  return typeof raw === 'string' ? raw : '';
}

export function getLutFileName(params = {}) {
  const raw = params.file ?? params.lut ?? params.path ?? '';
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * Build locked effect params: raw .cube text + SHA-256 asset hash + strength.
 * @param {{ content: string | Uint8Array | ArrayBuffer, file?: string, strength?: number, mode?: string }} options
 */
export function lockLut(options = {}) {
  const { content, file = '', strength = 1, mode = 'color' } = options;
  const text = decodeCubeText(content);
  const cube = parseCube(text);
  const hash = sha256Hex(content instanceof Uint8Array || content instanceof ArrayBuffer || ArrayBuffer.isView(content) ? content : text);
  const s = normalizeLutStrength(strength);
  return {
    file: String(file || 'look.cube'),
    strength: s,
    mode: String(mode || 'color'),
    hash,
    cube: text,
    dimension: cube.dimension,
    size: cube.size,
    title: cube.title,
  };
}

export function verifyLutLock(params = {}) {
  const cubeText = getLutCubeText(params);
  if (!cubeText) {
    throw new LutCubeError(LUT_CUBE_ERROR_CODES.LOCK_HASH_MISMATCH, 'Locked LUT params are missing cube data');
  }
  const hash = getLutHash(params);
  if (!hash) {
    throw new LutCubeError(LUT_CUBE_ERROR_CODES.LOCK_HASH_MISMATCH, 'Locked LUT params are missing asset hash');
  }
  const actual = sha256Hex(cubeText);
  if (actual !== hash) {
    throw new LutCubeError(
      LUT_CUBE_ERROR_CODES.LOCK_HASH_MISMATCH,
      `Locked LUT hash mismatch (expected ${hash}, got ${actual})`,
      { expected: hash, actual },
    );
  }
  return parseCube(cubeText);
}

/** Apply a parsed cube to RGB24 bytes with strength mixing; returns a new Uint8Array. */
export function applyLutToRgb(rgb, cube, strength = 1) {
  const s = normalizeLutStrength(strength);
  const out = new Uint8Array(rgb.length);
  if (s <= 0) {
    out.set(rgb);
    return out;
  }
  for (let i = 0; i + 2 < rgb.length; i += 3) {
    const r = rgb[i] / 255;
    const g = rgb[i + 1] / 255;
    const b = rgb[i + 2] / 255;
    const mapped = sampleLut(cube, r, g, b);
    out[i] = Math.round(clamp01(r + (mapped[0] - r) * s) * 255);
    out[i + 1] = Math.round(clamp01(g + (mapped[1] - g) * s) * 255);
    out[i + 2] = Math.round(clamp01(b + (mapped[2] - b) * s) * 255);
  }
  return out;
}

export function applyLutInPlace(rgb, cube, strength = 1) {
  const next = applyLutToRgb(rgb, cube, strength);
  rgb.set(next);
  return rgb;
}

export function applyLutParamsToRgb(rgb, params = {}) {
  const s = getLutStrength(params);
  if (s <= 0) return { rgb: new Uint8Array(rgb), info: null };
  const mode = String(params.mode ?? 'color').toLowerCase();
  let source = rgb;
  if (mode === 'bw') {
    source = new Uint8Array(rgb.length);
    for (let i = 0; i + 2 < rgb.length; i += 3) {
      const l = Math.round(0.299 * rgb[i] + 0.587 * rgb[i + 1] + 0.114 * rgb[i + 2]);
      source[i] = l; source[i + 1] = l; source[i + 2] = l;
    }
  }
  const cubeText = getLutCubeText(params);
  if (!cubeText) return { rgb: new Uint8Array(source), info: null };
  const cube = verifyLutLock(params);
  return {
    rgb: applyLutToRgb(source, cube, s),
    info: { hash: getLutHash(params), dimension: cube.dimension, size: cube.size, title: cube.title },
  };
}

/** Canonical strength-baked cube text. Strength mixing is baked into table entries
 * so FFmpeg trilinear/linear interpolation matches preview exactly. */
export function bakeCubeForStrength(cube, strength = 1) {
  const s = normalizeLutStrength(strength);
  const lines = [];
  lines.push(`TITLE "Montacut locked LUT"`);
  lines.push(`${cube.dimension === 1 ? 'LUT_1D_SIZE' : 'LUT_3D_SIZE'} ${cube.size}`);
  lines.push(`DOMAIN_MIN ${cube.domainMin.map((v) => v.toFixed(8)).join(' ')}`);
  lines.push(`DOMAIN_MAX ${cube.domainMax.map((v) => v.toFixed(8)).join(' ')}`);
  const count = cube.entryCount;
  const { size, data, domainMin, domainMax } = cube;
  for (let i = 0; i < count; i += 1) {
    let gridT;
    if (cube.dimension === 3) {
      const r = i % size;
      const g = Math.floor(i / size) % size;
      const b = Math.floor(i / (size * size));
      // Grid values are represented in normalized domain space; baking blends
      // against the actual input RGB normalized value for each channel.
      const vr = domainMin[0] + (r / (size - 1)) * (domainMax[0] - domainMin[0]);
      const vg = domainMin[1] + (g / (size - 1)) * (domainMax[1] - domainMin[1]);
      const vb = domainMin[2] + (b / (size - 1)) * (domainMax[2] - domainMin[2]);
      const out = [0, 0, 0];
      for (let c = 0; c < 3; c += 1) {
        const original = c === 0 ? vr : c === 1 ? vg : vb;
        out[c] = clamp01(original + (data[i * 3 + c] - original) * s);
      }
      lines.push(out.map((v) => v.toFixed(8)).join(' '));
    } else {
      gridT = i / (size - 1);
      const out = [0, 0, 0];
      for (let c = 0; c < 3; c += 1) {
        const original = domainMin[c] + gridT * (domainMax[c] - domainMin[c]);
        out[c] = clamp01(original + (data[i * 3 + c] - original) * s);
      }
      lines.push(out.map((v) => v.toFixed(8)).join(' '));
    }
  }
  return `${lines.join('\n')}\n`;
}

/** FFmpeg filter fragment for a LUT layer. Legacy unlocked paths keep lut3d=file=<path>.
 * Locked LUTs reference their content hash file name; the Rust renderer materializes it. */
export function lutLayerFilters(params = {}, options = {}) {
  const strength = getLutStrength(params);
  if (strength <= 0) return [];
  const mode = String(params.mode ?? 'color').toLowerCase();
  const out = [];
  if (mode === 'bw') out.push('hue=s=0');
  const cubeText = getLutCubeText(params);
  if (cubeText) {
    const cube = verifyLutLock(params);
    const hash = getLutHash(params);
    const fileName = options.materializedPath || `${hash}-s${float64BitsHex(clamp01(strength))}.cube`;
    const escaped = String(fileName).replace(/[\\':,;\[\]=%]/g, (ch) => `\\${ch}`);
    const filter = cube.dimension === 1 ? 'lut1d' : 'lut3d';
    const interp = cube.dimension === 1 ? 'linear' : 'trilinear';
    out.push(`${filter}=file=${escaped}:interp=${interp}`);
    return out;
  }
  const file = getLutFileName(params);
  if (file) {
    const escaped = file.replace(/[\\':,;\[\]=%]/g, (ch) => `\\${ch}`);
    out.push(`lut3d=file=${escaped}`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Shared UI/API/MCP/recipe command helpers (pure, DOM-free)
// ---------------------------------------------------------------------------

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function normalizeStrengthOrThrow(value) {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1) {
    throw new LutCubeError(LUT_CUBE_ERROR_CODES.INVALID_STRENGTH, `LUT strength must be between 0 and 1 (got ${String(value)})`, { strength: value });
  }
  return n;
}

function findClip(clips, clipId) {
  const idx = (clips ?? []).findIndex((c) => c.clip_id === clipId);
  if (idx < 0) {
    throw new LutCubeError('LUT_CLIP_NOT_FOUND', `Clip "${clipId}" not found`, { clipId });
  }
  return idx;
}

function nextLutId(clips, clipId) {
  const clip = clips.find((c) => c.clip_id === clipId);
  const used = new Set((clip?.effects ?? []).map((l) => l.id));
  let n = 1;
  while (used.has(`fx-lut-${n}`)) n += 1;
  return `fx-lut-${n}`;
}

/** Apply/lock a LUT onto a clip's non-destructive effect stack. */
export function applyLutToClips(clips, { clipId, effectId, content, file = 'look.cube', strength = 1, mode = 'color' } = {}) {
  if (!Array.isArray(clips)) throw new LutCubeError('LUT_INVALID_CLIPS', 'clips must be an array');
  const idx = findClip(clips, clipId);
  const s = normalizeStrengthOrThrow(strength);
  const params = lockLut({ content, file, strength: s, mode });
  const next = clone(clips);
  const clip = next[idx];
  clip.effects = Array.isArray(clip.effects) ? clip.effects : [];
  const id = effectId || nextLutId(next, clipId);
  const existing = clip.effects.find((l) => l.id === id);
  if (existing) {
    existing.kind = 'video';
    existing.type = 'lut';
    existing.params = { ...(existing.params ?? {}), ...params };
  } else {
    clip.effects.push({ id, kind: 'video', type: 'lut', enabled: true, bypass: false, params });
  }
  return {
    clips: next,
    effectId: id,
    effect: clone(clip.effects.find((l) => l.id === id)),
    lut: {
      hash: params.hash,
      file: params.file,
      strength: s,
      dimension: params.dimension,
      size: params.size,
      title: params.title,
    },
  };
}

/** Update strength (0..1) of an existing LUT layer. */
export function setLutStrength(clips, { clipId, effectId, strength } = {}) {
  if (!Array.isArray(clips)) throw new LutCubeError('LUT_INVALID_CLIPS', 'clips must be an array');
  const idx = findClip(clips, clipId);
  const s = normalizeStrengthOrThrow(strength);
  const next = clone(clips);
  const clip = next[idx];
  const layers = (clip.effects ?? []).filter((l) => l.type === 'lut');
  const layer = effectId ? layers.find((l) => l.id === effectId) : layers[layers.length - 1];
  if (!layer) {
    throw new LutCubeError('LUT_LAYER_NOT_FOUND', `LUT layer not found on clip "${clipId}"`, { clipId, effectId });
  }
  layer.params = { ...(layer.params ?? {}), strength: s };
  return { clips: next, effectId: layer.id, effect: clone(layer), strength: s };
}

/** Common API/MCP/recipe executor. recipe: { steps: [...] } or array of actions. */
export function runLutRecipe(clips, recipe) {
  const steps = Array.isArray(recipe) ? recipe : isObj(recipe) && Array.isArray(recipe.steps) ? recipe.steps : isObj(recipe) ? [recipe] : null;
  if (!steps) throw new LutCubeError('LUT_INVALID_RECIPE', 'LUT recipe must be an object, array, or { steps }');
  let current = clone(clips ?? []);
  const results = [];
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    if (!isObj(step)) throw new LutCubeError('LUT_INVALID_RECIPE', `Recipe step ${i} must be an object`, { step: i });
    const action = String(step.action ?? step.op ?? 'apply').toLowerCase();
    if (action === 'apply' || action === 'lock') {
      const res = applyLutToClips(current, {
        clipId: step.clipId ?? step.clip_id,
        effectId: step.effectId ?? step.effect_id,
        content: step.content ?? step.cube,
        file: step.file ?? step.name ?? 'look.cube',
        strength: step.strength ?? 1,
        mode: step.mode ?? 'color',
      });
      current = res.clips;
      results.push({ action: 'apply', clipId: step.clipId ?? step.clip_id, effectId: res.effectId, lut: res.lut });
    } else if (action === 'strength' || action === 'set_strength' || action === 'params') {
      const res = setLutStrength(current, {
        clipId: step.clipId ?? step.clip_id,
        effectId: step.effectId ?? step.effect_id,
        strength: step.strength ?? step.mix,
      });
      current = res.clips;
      results.push({ action: 'strength', clipId: step.clipId ?? step.clip_id, effectId: res.effectId, strength: res.strength });
    } else if (action === 'validate') {
      const cube = parseCube(step.content ?? step.cube);
      results.push({ action: 'validate', dimension: cube.dimension, size: cube.size, title: cube.title, hash: sha256Hex(step.content ?? step.cube) });
    } else {
      throw new LutCubeError('LUT_UNKNOWN_ACTION', `Unknown LUT action "${action}"`, { step: i, action });
    }
  }
  return { clips: current, results };
}

// ---------------------------------------------------------------------------
// Localized labels (ko default, en, ja)
// ---------------------------------------------------------------------------
export const LUT_LABELS = Object.freeze({
  ko: Object.freeze({
    sectionTitle: 'LUT (.cube)',
    fileLabel: 'LUT 파일',
    chooseFile: '파일 선택',
    noFile: '선택된 .cube 파일 없음',
    strengthLabel: '강도',
    locked: '프로젝트에 잠금 저장됨',
    unlocked: '파일을 선택하면 프로젝트에 잠금 저장됩니다',
    hashLabel: '자산 해시',
    parseError: 'LUT 파일 오류',
    invalidStrength: '강도는 0~1 사이여야 합니다',
    modeLabel: '모드',
    modeColor: '컬러',
    modeBw: '흑백',
    remove: '제거',
    apply: 'LUT 적용',
  }),
  en: Object.freeze({
    sectionTitle: 'LUT (.cube)',
    fileLabel: 'LUT file',
    chooseFile: 'Choose file',
    noFile: 'No .cube file selected',
    strengthLabel: 'Strength',
    locked: 'Locked into project',
    unlocked: 'Choose a file to lock it into the project',
    hashLabel: 'Asset hash',
    parseError: 'LUT file error',
    invalidStrength: 'Strength must be between 0 and 1',
    modeLabel: 'Mode',
    modeColor: 'Color',
    modeBw: 'Black & white',
    remove: 'Remove',
    apply: 'Apply LUT',
  }),
  ja: Object.freeze({
    sectionTitle: 'LUT (.cube)',
    fileLabel: 'LUT ファイル',
    chooseFile: 'ファイルを選択',
    noFile: '.cube ファイル未選択',
    strengthLabel: '強度',
    locked: 'プロジェクトにロック保存済み',
    unlocked: 'ファイルを選択するとプロジェクトにロック保存されます',
    hashLabel: 'アセットハッシュ',
    parseError: 'LUT ファイルエラー',
    invalidStrength: '強度は 0〜1 の範囲で指定してください',
    modeLabel: 'モード',
    modeColor: 'カラー',
    modeBw: 'モノクロ',
    remove: '削除',
    apply: 'LUT を適用',
  }),
});

export function lutLabels(language = 'ko') {
  return LUT_LABELS[language] ?? LUT_LABELS.ko;
}
