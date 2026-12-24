// MontaCut local QC measurement engine — pure pixel math, no I/O, no network, no tokens.
// One measurement engine for every review mode; review modes only supply thresholds (see profiles.mjs).

export const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

/** True when a frame descriptor is usable (positive size and a full rgb24 pixel buffer). */
export function hasPixels(frame) {
  if (!frame || !frame.pixels) return false;
  const n = (frame.width | 0) * (frame.height | 0);
  return n > 0 && frame.pixels.length >= n * 3;
}

/** Frame-level statistics for a single rgb24 frame. */
export function frameStats(pixels, width, height) {
  const n = width * height;
  if (!n || width < 1 || height < 1) throw new Error('frameStats: invalid frame size');
  if (!pixels || pixels.length < n * 3) throw new Error('frameStats: pixel buffer too small');
  const hist = new Uint32Array(256);
  let sum = 0, r = 0, g = 0, b = 0, black = 0, white = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const rr = pixels[o], gg = pixels[o + 1], bb = pixels[o + 2];
    r += rr; g += gg; b += bb;
    const y = luma(rr, gg, bb);
    const yi = y < 0 ? 0 : y > 255 ? 255 : y | 0;
    hist[yi]++;
    sum += y;
    if (y < 20) black++;
    if (y > 235) white++;
  }
  const mean = sum / n;
  let varSum = 0, p05 = 0, p50 = 0, p95 = 0, acc = 0;
  let got05 = false, got50 = false, got95 = false;
  for (let y = 0; y < 256; y++) {
    acc += hist[y];
    if (!got05 && acc >= n * 0.05) { p05 = y; got05 = true; }
    if (!got50 && acc >= n * 0.5) { p50 = y; got50 = true; }
    if (!got95 && acc >= n * 0.95) { p95 = y; got95 = true; }
    varSum += hist[y] * (y - mean) * (y - mean);
  }
  const L = (i) => luma(pixels[i * 3], pixels[i * 3 + 1], pixels[i * 3 + 2]);
  let grad = 0, gradCount = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const c = L(i);
      if (x + 1 < width) { grad += Math.abs(L(i + 1) - c); gradCount++; }
      if (y + 1 < height) { grad += Math.abs(L(i + width) - c); gradCount++; }
    }
  }
  return {
    n, mean, std: Math.sqrt(varSum / n), p05, p50, p95,
    blackRatio: black / n, whiteRatio: white / n,
    gradient: gradCount ? grad / gradCount : 0,
    r: r / n, g: g / n, b: b / n,
  };
}

/** Absolute mean-difference between two same-size rgb24 frames (0..255). */
export function frameDiff(a, b) {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.abs(a[i] - b[i]);
  return n ? sum / n : 0;
}

/** Perceptual hash: 8x8 luma grid compared against the grid average -> 64 bits. */
export function ahash64(pixels, width, height) {
  const cells = new Float64Array(64);
  const cw = width / 8, ch = height / 8;
  let sum = 0;
  for (let cy = 0; cy < 8; cy++) {
    for (let cx = 0; cx < 8; cx++) {
      const x0 = Math.floor(cx * cw), x1 = Math.max(x0 + 1, Math.floor((cx + 1) * cw));
      const y0 = Math.floor(cy * ch), y1 = Math.max(y0 + 1, Math.floor((cy + 1) * ch));
      let s = 0, c = 0;
      for (let y = y0; y < Math.min(y1, height); y++) {
        for (let x = x0; x < Math.min(x1, width); x++) {
          const o = (y * width + x) * 3;
          s += luma(pixels[o], pixels[o + 1], pixels[o + 2]);
          c++;
        }
      }
      const m = c ? s / c : 0;
      cells[cy * 8 + cx] = m;
      sum += m;
    }
  }
  const avg = sum / 64;
  let lo = 0, hi = 0;
  for (let i = 0; i < 32; i++) {
    if (cells[i] > avg) lo |= 1 << i;
    if (cells[i + 32] > avg) hi |= 1 << i;
  }
  return [lo >>> 0, hi >>> 0];
}

export function hamming(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let x = (a[i] ^ b[i]) >>> 0;
    while (x) { x &= x - 1; d++; }
  }
  return d;
}

/**
 * Skin-color mask (YCbCr skin box) + connected blobs + face-ish blobs.
 * Geometry heuristic only: reports whether a face-sized skin region exists and its size.
 */
export function skinBlobs(pixels, width, height) {
  const n = width * height;
  const mask = new Uint8Array(n);
  let skin = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const r = pixels[o], g = pixels[o + 1], b = pixels[o + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    if (y > 30 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 175) { mask[i] = 1; skin++; }
  }
  const labels = new Int32Array(n).fill(-1);
  const blobs = [];
  const stack = new Int32Array(n);
  for (let start = 0; start < n; start++) {
    if (mask[start] !== 1 || labels[start] !== -1) continue;
    let sp = 0;
    stack[sp++] = start;
    labels[start] = start;
    let area = 0, x0 = width, x1 = -1, y0 = height, y1 = -1, sumY = 0, sumX = 0;
    while (sp > 0) {
      const i = stack[--sp];
      area++;
      const x = i % width, y = (i / width) | 0;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      sumX += x; sumY += y;
      if (x > 0 && mask[i - 1] === 1 && labels[i - 1] === -1) { labels[i - 1] = start; stack[sp++] = i - 1; }
      if (x + 1 < width && mask[i + 1] === 1 && labels[i + 1] === -1) { labels[i + 1] = start; stack[sp++] = i + 1; }
      if (y > 0 && mask[i - width] === 1 && labels[i - width] === -1) { labels[i - width] = start; stack[sp++] = i - width; }
      if (y + 1 < height && mask[i + width] === 1 && labels[i + width] === -1) { labels[i + width] = start; stack[sp++] = i + width; }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    blobs.push({
      area, areaRatio: area / n,
      x: sumX / area / width, y: sumY / area / height,
      bbox: { x0: x0 / width, y0: y0 / height, x1: (x1 + 1) / width, y1: (y1 + 1) / height },
      wRatio: bw / width, hRatio: bh / height,
      aspect: bw / Math.max(1, bh),
      fill: area / Math.max(1, bw * bh),
    });
  }
  blobs.sort((a, b) => b.area - a.area);
  const faces = blobs.filter((b) =>
    b.areaRatio >= 0.004 && b.areaRatio <= 0.35 && b.aspect >= 0.45 && b.aspect <= 1.8 && b.fill >= 0.35);
  return { blobs, faces, skinRatio: skin / n };
}

/** Edge density (fraction of pixels on strong luma edges) — sharpness / artifact proxy. */
export function edgeDensity(pixels, width, height, threshold = 40) {
  const L = (i) => luma(pixels[i * 3], pixels[i * 3 + 1], pixels[i * 3 + 2]);
  let count = 0, edges = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const c = L(i);
      const gx = L(i + 1) - L(i - 1);
      const gy = L(i + width) - L(i - width);
      if (Math.sqrt(gx * gx + gy * gy) > threshold) edges++;
      count++;
    }
  }
  return count ? edges / count : 0;
}

/** High-frequency energy ratio: high-pass variance / total variance (blur detector). */
export function hfRatio(pixels, width, height) {
  const L = (x, y) => {
    const i = (y * width + x) * 3;
    return luma(pixels[i], pixels[i + 1], pixels[i + 2]);
  };
  let sum = 0, n = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { sum += L(x, y); n++; }
  const mean = sum / Math.max(1, n);
  let varAll = 0, varHf = 0, m = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const c = L(x, y);
      const nb = (L(x + 1, y) + L(x - 1, y) + L(x, y + 1) + L(x, y - 1)) / 4;
      varAll += (c - mean) * (c - mean);
      varHf += (c - nb) * (c - nb);
      m++;
    }
  }
  if (!m) return { ratio: 0, varAll: 0, varHf: 0, mean };
  return { ratio: varAll > 0 ? varHf / varAll : 0, varAll: varAll / m, varHf: varHf / m, mean };
}

/** Gray (0..255) luma plane for matching helpers. */
export function toGray(pixels, width, height) {
  const n = width * height;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    out[i] = Math.round(luma(pixels[o], pixels[o + 1], pixels[o + 2]));
  }
  return out;
}

/** Best global translation (dx,dy) of curGray relative to refGray within +-maxShift. */
export function shiftEstimate(refGray, curGray, width, height, maxShift = 20) {
  if (!refGray || !curGray) return { dx: 0, dy: 0, sad: 0 };
  let best = { dx: 0, dy: 0, sad: Infinity };
  for (let dy = -maxShift; dy <= maxShift; dy++) {
    for (let dx = -maxShift; dx <= maxShift; dx++) {
      let sad = 0, c = 0;
      const y0 = Math.max(0, -dy), y1 = Math.min(height, height - dy);
      const x0 = Math.max(0, -dx), x1 = Math.min(width, width - dx);
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          sad += Math.abs(curGray[(y + dy) * width + (x + dx)] - refGray[y * width + x]);
          c++;
        }
      }
      const avg = c ? sad / c : Infinity;
      const mag = dx * dx + dy * dy;
      const bestMag = best.dx * best.dx + best.dy * best.dy;
      if (c && (avg < best.sad - 1e-9 || (Math.abs(avg - best.sad) <= 1e-9 && mag < bestMag))) {
        best = { dx, dy, sad: avg };
      }
    }
  }
  return best.sad === Infinity ? { dx: 0, dy: 0, sad: 0 } : best;
}

/**
 * Failure-tolerant variant of frameStats: returns null instead of throwing so that a
 * partially decoded clip still yields metrics for the samples that did decode.
 */
export function frameStatsSafe(frame) {
  if (!hasPixels(frame)) return null;
  try {
    return frameStats(frame.pixels, frame.width, frame.height);
  } catch {
    return null;
  }
}
