/**
 * Seeded, deterministic PRNG for the IR command fuzz harness.
 * Uses only integer bit operations so the same seed yields the same stream
 * across Node versions and platforms.
 */

/** Normalize a numeric or textual seed into an unsigned 32-bit integer. */
export function normalizeSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return Math.trunc(seed) >>> 0;
  }
  const text = String(seed ?? '');
  // FNV-1a 32-bit over UTF-16 code units (stable for ASCII labels and seeds).
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Create a mulberry32-based RNG.
 * @param {number|string} seed
 */
export function createRng(seed) {
  const initialSeed = normalizeSeed(seed);
  let state = initialSeed;

  function nextUint32() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  function next() {
    return nextUint32() / 4294967296;
  }

  function int(min, max) {
    if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) {
      throw new RangeError(`invalid int range ${min}..${max}`);
    }
    const span = max - min + 1;
    return min + (nextUint32() % span);
  }

  function bool(probability = 0.5) {
    return next() < probability;
  }

  function pick(items) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new RangeError('pick() requires a non-empty array');
    }
    return items[int(0, items.length - 1)];
  }

  function shuffle(items) {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = int(0, i);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  function weighted(items) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new RangeError('weighted() requires a non-empty array');
    }
    const total = items.reduce((sum, item) => sum + item.weight, 0);
    let roll = next() * total;
    for (const item of items) {
      roll -= item.weight;
      if (roll < 0) return item.value;
    }
    return items[items.length - 1].value;
  }

  function fork(label) {
    return createRng(`${initialSeed}:${label}:${nextUint32()}`);
  }

  return { seed: initialSeed, nextUint32, next, int, bool, pick, shuffle, weighted, fork };
}
