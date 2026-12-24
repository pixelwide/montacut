// Clip metric extraction: turns already-decoded samples (frames + audio window) into the
// numeric metric map consumed by judge.mjs. No decoding, no I/O here.

import {
  ahash64, edgeDensity, frameDiff, frameStats, hamming, hfRatio, shiftEstimate, skinBlobs, toGray,
} from './measure.mjs';

export class MetricError extends Error {
  constructor(code, message) { super(message); this.name = 'MetricError'; this.code = code; }
}

/** Frames: [{pixels, width, height, timestamp_ms?}], config: {lipsync_offset_ms, lipsync_amplitude}. */
export function measureClip({ clip_id = 'clip', frames, audio } = {}, cfg = {}) {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new MetricError('NO_FRAMES', '측정할 프레임이 없습니다');
  }
  const w = frames[0].width, h = frames[0].height;
  const stats = [];
  const hashes = [];
  const grays = [];
  const bboxes = [];
  const skins = [];
  for (const f of frames) {
    if (f.width !== w || f.height !== h) throw new MetricError('SIZE_MISMATCH', '클립 내 프레임 크기가 다릅니다');
    stats.push(frameStats(f.pixels, w, h));
    hashes.push(ahash64(f.pixels, w, h));
    grays.push(toGray(f.pixels, w, h));
    const sb = skinBlobs(f.pixels, w, h);
    skins.push(sb);
    const face = sb.faces[0] ?? null;
    bboxes.push(face ? face.bbox : null);
  }

  // Deltas: inter-frame diff, shift (shake), hf ratio, edge density.
  let diffSum = 0, diffMax = 0, shiftSum = 0, shiftMax = 0, hashDrift = 0;
  let hfSum = 0, edgeSum = 0, faceCount = 0, faceAreaSum = 0;
  for (let i = 0; i < frames.length; i++) {
    const sr = hfRatio(frames[i].pixels, w, h);
    hfSum += sr.ratio;
    edgeSum += edgeDensity(frames[i].pixels, w, h) * 100; // percent of pixels on strong edges
    const faces = skins[i].faces;
    if (faces.length > 0) { faceCount++; faceAreaSum += faces[0].areaRatio; }
    if (i > 0) {
      const d = frameDiff(frames[i - 1].pixels, frames[i].pixels);
      diffSum += d;
      if (d > diffMax) diffMax = d;
      const sh = shiftEstimate(grays[i - 1], grays[i], w, h, cfg.maxShift ?? 20);
      const mag = Math.sqrt(sh.dx * sh.dx + sh.dy * sh.dy);
      shiftSum += mag;
      if (mag > shiftMax) shiftMax = mag;
      hashDrift += hamming(hashes[i - 1], hashes[i]);
    }
  }
  const n = frames.length;
  const denom = Math.max(1, n - 1);
  const shake = shiftMax;
  const shakeMean = shiftSum / denom;
  const freeze = diffSum / denom;
  const hf = hfSum / n;
  const sharpness = edgeSum / n;
  const faceRatio = faceCount / n;
  const faceSize = faceCount ? faceAreaSum / faceCount : 0;

  // Face/wardrobe consistency: hash drift + bbox jitter + skin-ratio jump.
  let facePresenceJumps = 0, bboxJitterSum = 0, skinJump = 0;
  for (let i = 1; i < n; i++) {
    const a = bboxes[i - 1], b = bboxes[i];
    if ((a && !b) || (!a && b)) facePresenceJumps++;
    if (a && b) {
      bboxJitterSum += (Math.abs(a.x0 - b.x0) + Math.abs(a.y0 - b.y0) + Math.abs(a.x1 - b.x1) + Math.abs(a.y1 - b.y1)) / 4;
    }
    const sa = skins[i - 1].skinRatio, sb = skins[i].skinRatio;
    skinJump = Math.max(skinJump, Math.abs(sa - sb));
  }
  const consistency = 0.6 * (hashDrift / denom) + 0.4 * (bboxJitterSum / denom) * 100 + facePresenceJumps * 4 + skinJump * 60;

  // Background melt: warp = share of pixels whose local high-pass residual is anomalous,
  // measured as the difference between consecutive frames' gradient planes (region scaling).
  const warp = backgroundMelt(frames, w, h);

  // Glyph garble: block-aligned luma variance in high-contrast flat regions (text-like), penalised
  // when edges are blocky instead of smooth.
  const text = textGarble(frames, w, h);

  // Finger proxy: fragmented small skin blobs (many tiny skin components = noisy hand shapes).
  const finger = fingerAnomaly(skins);

  const mean = stats.reduce((s, x) => s + x.mean, 0) / n;
  const std = stats.reduce((s, x) => s + x.std, 0) / n;
  const clipRatio = stats.reduce((s, x) => s + x.blackRatio + x.whiteRatio, 0) / n;

  const a = audio ?? {};
  const audioLevel = Number.isFinite(a.mean_dbfs) ? a.mean_dbfs : null;
  const audioPeak = Number.isFinite(a.peak_dbfs) ? a.peak_dbfs : null;
  const lipsync = a.lipsync_score ?? null;

  const blur = Math.max(0, 1 - (hf / (cfg.hfReference ?? 0.06))); // 0 = crisp, 1 = washed
  const objVanish = Math.max(0, Math.min(1, (consistency / 20) + (warp > 1.6 ? 0.35 : 0)));

  return {
    clip_id,
    frames: n,
    width: w,
    height: h,
    metrics: {
      shake: round2(shake), shake_mean: round2(shakeMean),
      exposure: round2(mean), std: round2(std),
      clipping: round4(clipRatio),
      sharpness: round3(sharpness), hf_ratio: round4(hf),
      black_frame: round4(Math.max(...stats.map((s) => s.blackRatio))),
      face_ratio: round3(faceRatio), face_size: round3(faceSize),
      freeze: round3(freeze),
      lipsync: lipsync == null ? null : round3(lipsync),
      audio_level: audioLevel == null ? null : round2(audioLevel),
      audio_clip: audioPeak == null ? null : round2(audioPeak),
      ai_finger: round3(finger), ai_face_melt: round3(blur), ai_text_garble: round3(text),
      ai_consistency: round2(consistency),
      ai_lipsync: Number.isFinite(a.lipsync_offset_frames) ? a.lipsync_offset_frames : null,
      ai_background_melt: round3(warp), ai_object_vanish: round3(objVanish),
    },
    extras: { face_presence_jumps: facePresenceJumps, skin_ratio: round4(skins[n - 1].skinRatio) },
  };
}

function backgroundMelt(frames, w, h) {
  // For each adjacent pair, compute normalized gradient-plane correlation in 8x8 blocks.
  // Melting backgrounds lose local edge alignment while keeping global brightness.
  let score = 0, pairs = 0;
  const step = Math.max(1, Math.floor(frames.length / 8));
  for (let i = step; i < frames.length; i += step) {
    const a = frames[i - step].pixels, b = frames[i].pixels;
    let s = 0, c = 0;
    for (let y = 1; y < h - 1; y += 2) {
      for (let x = 1; x < w - 1; x += 2) {
        const ga = Math.abs(lumaAt(a, x + 1, y, w) - lumaAt(a, x - 1, y, w));
        const gb = Math.abs(lumaAt(b, x + 1, y, w) - lumaAt(b, x - 1, y, w));
        s += Math.abs(ga - gb);
        c++;
      }
    }
    score += c ? s / c : 0;
    pairs++;
  }
  // Scale: ~0..24 warp score (thresholds are in the same unit, e.g. 1.6).
  return pairs ? score / pairs / 5 : 0;
}

function lumaAt(p, x, y, w) {
  const o = (y * w + x) * 3;
  return 0.299 * p[o] + 0.587 * p[o + 1] + 0.114 * p[o + 2];
}

function textGarble(frames, w, h) {
  let total = 0;
  for (const f of frames) {
    const p = f.pixels;
    let blocky = 0, count = 0;
    const bw = Math.max(4, w >> 4), bh = Math.max(4, h >> 4);
    for (let by = 0; by + bh <= h; by += bh) {
      for (let bx = 0; bx + bw <= w; bx += bw) {
        let mean = 0, c = 0;
        for (let y = by; y < by + bh; y++) for (let x = bx; x < bx + bw; x++) { mean += lumaAt(p, x, y, w); c++; }
        mean /= c;
        let hi = 0, lo = 0;
        for (let y = by; y < by + bh; y++) for (let x = bx; x < bx + bw; x++) {
          const v = lumaAt(p, x, y, w);
          if (v > mean + 45) hi++; else if (v < mean - 45) lo++;
        }
        const frac = (hi + lo) / c;
        if (frac > 0.12 && frac < 0.55) blocky++; // high-contrast strokes confined to block => text-like
        count++;
      }
    }
    total += count ? blocky / count : 0;
  }
  // Natural footage fills only a few 8x8 grid blocks with confined high-contrast strokes.
  const mean = total / Math.max(1, frames.length);
  return Math.round(Math.min(1, Math.max(0, (mean - 0.10) / 0.25)) * 1000) / 1000;
}

function fingerAnomaly(skins) {
  let score = 0;
  for (const sb of skins) {
    const small = sb.blobs.filter((b) => b.areaRatio >= 0.0004 && b.areaRatio < 0.008 && b.fill > 0.25);
    // Several isolated finger-sized skin blobs in one frame => hand shape anomaly. Skin regions
    // are textured (eyes, lips, hair) and fragment; hands are smooth and unfragmented, so only
    // frames without any large coherent skin region are penalized.
    const hasCoherentFace = sb.faces.some((f) => f.areaRatio >= 0.03 && f.fill >= 0.5);
    const n = small.length;
    const anomaly = n >= 5 && n <= 12 && !hasCoherentFace ? Math.min(1, (n - 4) * 0.25) : 0;
    score = Math.max(score, anomaly);
  }
  return score;
}

const round2 = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;
const round4 = (v) => Math.round(v * 10000) / 10000;
