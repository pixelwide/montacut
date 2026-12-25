// @ts-nocheck
/**
 * fft-analysis.mjs — 몬타컷 FFT 분석 엔진 (본체 공통 모듈, 순수·결정적).
 *
 * 요구(사장님 2026-12-24 08:14 KST): 곡·클립 오디오를 FFT로 주파수 대역별(저음·중음·고음)
 * 분석해 캐시하고 여러 기능이 공유한다. 로컬 계산만 사용(API 토큰 0), DOM/FFmpeg 의존 없음.
 *
 * 아스트라53 선행 규약 계약(2026-12-24 16:13 판정):
 *   - PCM 기준: mono Float64 정규화(-1..1). Int16Array 입력은 그것 자체를 단일 채널로 해석.
 *     채널 배열([{samples, sampleRate?}])은 채널 정책에 따라 하나/평균만 사용.
 *   - 샘플 타임스탬프: frame k 의 윈도우 중심(center) = k * hopSamples / sampleRate.
 *   - 윈도우/홉: FFT size 2048, hop 512, 주기적 Hann 창.
 *   - 채널 정책: 기본 'mono' 평균. 'left'/'right'/숫자 인덱스 가능. 다른 샘플레이트 채널 거부.
 *   - p63(비주얼라이저)·p82(자동 비트검출)는 이 공통 결과(bandFrames/detectBeats)를 재사용한다.
 *     독립 자동검출 신설 금지.
 */

import {
  createFftCacheKey,
  validatePcmProvider,
} from './fft-supply-contract.mjs';

export const FFT_ANALYSIS_CONTRACT = Object.freeze({
  version: 1,
  name: 'montacut-fft-analysis',
  pcm: 'mono-f64-normalized',
  timestamp: 'window-center = frameIndex * hopSamples / sampleRate',
  fftSize: 2048,
  hopSamples: 512,
  window: 'periodic-hann',
  channelPolicy: 'mono-average',
  bands: Object.freeze({
    low: Object.freeze([20, 250]),
    mid: Object.freeze([250, 4000]),
    high: Object.freeze([4000, 16000]),
  }),
});

const EPS = 1e-12;
const MIN_HOP = 1;
const FINGERPRINT_BANDS = 16;

function assertAudio(samples) {
  if (!samples || typeof samples.length !== 'number') {
    throw new TypeError('samples must be an array/typed array');
  }
}

function nextPow2(n) {
  let size = 1;
  while (size < n) size *= 2;
  return size;
}

function pickChannels(input) {
  if (!Array.isArray(input)) return [input];
  if (input.length === 0) return [input];
  const first = input[0];
  const nested = (first !== null && typeof first === 'object' && typeof first.length === 'number')
    || (first && typeof first === 'object' && first.samples && typeof first.samples.length === 'number');
  if (!nested) return [input];
  return input.map((ch) => (ch && typeof ch === 'object' && ch.samples ? ch.samples : ch));
}

function toMono(input, channelPolicy = 'mono') {
  const channels = pickChannels(input);
  if (channels.length === 1) return channels[0];
  if (channelPolicy === 'left') return channels[0];
  if (channelPolicy === 'right') return channels[Math.min(1, channels.length - 1)];
  if (typeof channelPolicy === 'number') {
    const idx = Math.max(0, Math.min(channels.length - 1, Math.floor(channelPolicy)));
    return channels[idx];
  }
  const len = channels[0].length;
  for (const ch of channels) {
    if (ch.length !== len) throw new Error('INVALID_CHANNELS: channel lengths differ');
  }
  const out = new Float64Array(len);
  const inv = 1 / channels.length;
  for (const ch of channels) {
    const scale = ch instanceof Int16Array ? 1 / 32768 : 1;
    for (let i = 0; i < len; i++) out[i] += ch[i] * scale * inv;
  }
  return out;
}

/** Iterative radix-2 FFT (in-place), 0-padded to the next power of two. */
export function fftReal(samples, fftSize) {
  assertAudio(samples);
  const size = nextPow2(Math.max(2, fftSize ?? samples.length ?? 2));
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const n = Math.min(size, samples.length);
  for (let i = 0; i < n; i++) re[i] = samples[i];
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= size; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < size; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let k = 0; k < len / 2; k++) {
        const b = i + k + len / 2;
        const vRe = re[b] * curRe - im[b] * curIm;
        const vIm = re[b] * curIm + im[b] * curRe;
        const uRe = re[i + k];
        const uIm = im[i + k];
        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;
        re[b] = uRe - vRe;
        im[b] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
  return { re, im, size };
}

/** |X[k]|, k = 0..fftSize/2 (single-sided). */
export function computeMagnitudes(samples, fftSize) {
  const { re, im, size } = fftReal(samples, fftSize);
  const half = size / 2;
  const mag = new Float64Array(half + 1);
  for (let k = 0; k <= half; k++) mag[k] = Math.hypot(re[k], im[k]);
  return mag;
}

const HANN_CACHE = new Map();
function hannWindow(size) {
  let w = HANN_CACHE.get(size);
  if (!w) {
    w = new Float64Array(size);
    for (let i = 0; i < size; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size);
    HANN_CACHE.set(size, w);
  }
  return w;
}

function bandPower(mag, fftSize, sampleRate, lo, hi) {
  const nyquist = sampleRate / 2;
  const binHz = sampleRate / fftSize;
  const from = Math.max(1, Math.floor(lo / binHz));
  const to = Math.min(mag.length - 1, Math.ceil(Math.min(hi, nyquist) / binHz));
  let sum = 0;
  let count = 0;
  for (let k = from; k <= to; k++) { sum += mag[k] * mag[k]; count++; }
  return count > 0 ? sum / count : 0;
}

function toDb(value) {
  return 10 * Math.log10(Math.max(value, EPS));
}

function peakAbs(mono, scale, from, to) {
  let peak = 0;
  for (let i = from; i < to; i++) {
    const v = Math.abs(mono[i] * scale);
    if (v > peak) peak = v;
  }
  return peak;
}

/**
 * PCM -> 대역별 프레임 시계열(저음·중음·고음 + RMS + 피크).
 * 같은 입력 = 같은 출력(결정적), 캐시 키 = 입력 내용 해시.
 */
export function analyzeAudio(samples, options = {}) {
  assertAudio(samples);
  const sampleRate = options.sampleRate ?? 48000;
  if (!(sampleRate > 0)) throw new Error('INVALID_RATE: sampleRate must be > 0');
  if (Array.isArray(samples)) {
    for (const ch of samples) {
      if (ch && typeof ch === 'object' && ch.sampleRate !== undefined && ch.sampleRate !== sampleRate) {
        throw new Error('INVALID_CHANNELS: channel sampleRate mismatch');
      }
    }
  }
  const channelPolicy = options.channelPolicy ?? FFT_ANALYSIS_CONTRACT.channelPolicy;
  const mono = toMono(samples, channelPolicy);
  const fftSize = nextPow2(options.fftSize ?? FFT_ANALYSIS_CONTRACT.fftSize);
  const hop = Math.max(MIN_HOP, options.hopSamples ?? FFT_ANALYSIS_CONTRACT.hopSamples);
  const bands = options.bands ?? FFT_ANALYSIS_CONTRACT.bands;
  const scale = mono instanceof Int16Array ? 1 / 32768 : 1;
  const win = hannWindow(fftSize);

  const total = mono.length;
  const frameCount = total === 0 ? 0 : Math.max(1, Math.floor((total - 1) / hop) + 1);
  const maxFrames = options.maxFrames ?? 200000;
  if (frameCount > maxFrames) {
    throw new RangeError(`FFT_TOO_LONG: ${frameCount} frames exceeds maxFrames ${maxFrames}; split the audio or raise maxFrames explicitly`);
  }
  const frames = [];
  const scratch = new Float64Array(fftSize);

  for (let f = 0; f < frameCount; f++) {
    const center = f * hop;
    const start = center - (fftSize >> 1);
    for (let i = 0; i < fftSize; i++) {
      const src = start + i;
      const v = src >= 0 && src < total ? mono[src] * scale : 0;
      scratch[i] = v * win[i];
    }
    const mag = computeMagnitudes(scratch, fftSize);
    const low = bandPower(mag, fftSize, sampleRate, bands.low[0], bands.low[1]);
    const mid = bandPower(mag, fftSize, sampleRate, bands.mid[0], bands.mid[1]);
    const high = bandPower(mag, fftSize, sampleRate, bands.high[0], bands.high[1]);
    const rStart = Math.max(0, start);
    const rEnd = Math.min(total, start + fftSize);
    let sumSq = 0;
    for (let i = rStart; i < rEnd; i++) { const v = mono[i] * scale; sumSq += v * v; }
    const rms = rEnd > rStart ? Math.sqrt(sumSq / (rEnd - rStart)) : 0;
    frames.push({
      index: f,
      centerSample: center,
      t: center / sampleRate,
      low, mid, high, rms,
      lowDb: toDb(low),
      midDb: toDb(mid),
      highDb: toDb(high),
      rmsDb: toDb(rms * rms),
      peak: Math.max(peakAbs(mono, scale, rStart, rEnd), peakAbs(mono, scale, f * hop, Math.min(total, (f + 1) * hop)), f === frameCount - 1 ? peakAbs(mono, scale, Math.max(0, total - hop), total) : 0),
    });
  }

  return {
    contract: FFT_ANALYSIS_CONTRACT,
    assetId: options.assetId ?? null,
    sampleRate,
    fftSize,
    hopSamples: hop,
    hopSec: hop / sampleRate,
    frameCount,
    durationSec: total === 0 ? 0 : (total - 1) / sampleRate,
    bands,
    channelPolicy,
    frames,
    cacheKey: analysisCacheKey(mono, {
      sampleRate,
      fftSize,
      hopSamples: hop,
      channelPolicy,
    }),
  };
}

function fnv1a(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** 결정적 캐시 키: PCM 전 샘플 해시 + 계약 파라미터. */
export function analysisCacheKey(samples, options = {}) {
  const sampleRate = options.sampleRate ?? 48000;
  const fftSize = options.fftSize ?? FFT_ANALYSIS_CONTRACT.fftSize;
  const hopSamples = options.hopSamples ?? FFT_ANALYSIS_CONTRACT.hopSamples;
  const channelPolicy = options.channelPolicy ?? FFT_ANALYSIS_CONTRACT.channelPolicy;
  const bands = options.bands ?? FFT_ANALYSIS_CONTRACT.bands;
  const scale = samples instanceof Int16Array ? 1 / 32768 : 1;
  const bits = new DataView(new ArrayBuffer(4));
  let h = 2166136261;
  for (let i = 0; i < samples.length; i++) {
    bits.setFloat32(0, samples[i] * scale);
    h ^= bits.getUint32(0);
    h = Math.imul(h, 16777619);
  }
  const meta = `${sampleRate}|${fftSize}|${hopSamples}|${channelPolicy}|${samples.length}|${JSON.stringify(bands)}`;
  return `${fnv1a(meta)}-${(h >>> 0).toString(16).padStart(8, '0')}`;
}

// ── 공유 캐시(여러 기능이 같은 분석 객체 재사용) ────────────────────────────
const CACHE = new Map();
const CACHE_MAX = 64;

export function clearAnalysisCache() {
  CACHE.clear();
  SPECTRUM_CACHE.clear();
}

export function analysisCacheSize() {
  return CACHE.size;
}

export function getAnalysis(assetId, samples, options = {}) {
  assertAudio(samples);
  let key;
  const providerInput = options.provider ?? options.assetProvider ?? null;
  if (providerInput) {
    // App/screen callers with asset metadata share the canonical supply
    // contract cache key (asset version/content hash + PCM format + range +
    // analysis params), so cache invalidation matches the FFT contract.
    const provider = validatePcmProvider(providerInput);
    const request = {
      assetId: provider.assetId,
      channelIndex: options.request?.channelIndex
        ?? (typeof options.channelPolicy === 'number' ? options.channelPolicy : null),
      startSample: options.request?.startSample ?? 0,
      frameCount: options.request?.frameCount ?? null,
    };
    const params = {
      windowSize: options.fftSize ?? FFT_ANALYSIS_CONTRACT.fftSize,
      hopSize: options.hopSamples ?? FFT_ANALYSIS_CONTRACT.hopSamples,
      window: options.window ?? 'hann',
      scale: options.scale ?? 'linear',
      normalize: options.normalize === true,
      smoothing: options.smoothing ?? 0,
    };
    key = createFftCacheKey({ asset: provider, request, params });
  } else {
    const base = analysisCacheKey(toMono(samples, options.channelPolicy ?? FFT_ANALYSIS_CONTRACT.channelPolicy), options);
    key = `${assetId ?? 'pcm'}:${base}`;
  }
  const hit = CACHE.get(key);
  if (hit) return hit;
  const analysis = analyzeAudio(samples, { ...options, assetId: assetId ?? options.provider?.assetId ?? null });
  analysis.cacheKey = key;
  if (CACHE.size >= CACHE_MAX) CACHE.delete(CACHE.keys().next().value);
  CACHE.set(key, analysis);
  return analysis;
}

// ── 활용처 1: 비트 검출(킥·스네어 대역 분리) — p82 자동검출·p63 비주얼라이저 공통 ──
export function detectBeats(analysis, options = {}) {
  const { frames } = analysis;
  const hopSec = analysis.hopSec;
  const lowOn = onsetStrength(frames.map((f) => f.low), options.lowAlpha ?? 0.85);
  const highOn = onsetStrength(frames.map((f) => f.mid + f.high), options.highAlpha ?? 0.85);
  const lowTh = options.lowThreshold ?? adaptiveThreshold(lowOn, 1.5);
  const highTh = options.highThreshold ?? adaptiveThreshold(highOn, 1.5);
  const minGap = Math.max(1, Math.round((options.minGapSec ?? 0.12) / hopSec));
  const lowPeaks = pickPeaks(lowOn, lowTh, minGap);
  const highPeaks = pickPeaks(highOn, highTh, minGap);
  const lowBeats = lowPeaks.map((i) => ({
    time: +(i * hopSec).toFixed(4),
    band: 'low',
    strength: +(lowOn[i] / (lowTh || 1)).toFixed(4),
  }));
  const highBeats = highPeaks.map((i) => ({
    time: +(i * hopSec).toFixed(4),
    band: 'high',
    strength: +(highOn[i] / (highTh || 1)).toFixed(4),
  }));
  const beats = [...lowBeats, ...highBeats].sort((a, b) => a.time - b.time || a.band.localeCompare(b.band));
  return {
    beats,
    lowBeats,
    highBeats,
    bpm: estimateBpm(lowBeats.map((b) => b.time)),
    thresholds: { low: lowTh, high: highTh },
    contract: analysis.contract,
  };
}

function onsetStrength(env, alpha) {
  const out = new Array(env.length).fill(0);
  let mean = 0;
  for (let i = 0; i < env.length; i++) {
    mean = i === 0 ? env[i] : alpha * mean + (1 - alpha) * env[i];
    out[i] = env[i] > mean ? env[i] - mean : 0;
  }
  return out;
}

function adaptiveThreshold(on, factor) {
  let mean = 0;
  for (const v of on) mean += v;
  return (mean / Math.max(1, on.length)) * factor;
}

function pickPeaks(on, threshold, minGap) {
  const picked = [];
  for (let i = 1; i < on.length - 1; i++) {
    if (on[i] <= threshold) continue;
    if (on[i] < on[i - 1] || on[i] < on[i + 1]) continue;
    const last = picked[picked.length - 1];
    if (last !== undefined && i - last < minGap) {
      if (on[i] > on[last]) picked[picked.length - 1] = i;
      continue;
    }
    picked.push(i);
  }
  return picked;
}

function estimateBpm(times) {
  if (times.length < 2) return 0;
  const deltas = [];
  for (let i = 1; i < times.length; i++) {
    const d = times[i] - times[i - 1];
    if (d > 0.08 && d < 2) deltas.push(d);
  }
  if (!deltas.length) return 0;
  deltas.sort((a, b) => a - b);
  return Math.round(60 / deltas[deltas.length >> 1]);
}

// ── 활용처 2: 곡 에너지 곡선 ────────────────────────────────────────────────
export function energyCurve(analysis, options = {}) {
  const { frames, hopSec } = analysis;
  const spans = Math.max(1, Math.round((options.windowSec ?? 0.5) / hopSec));
  const out = [];
  for (let i = 0; i < frames.length; i += spans) {
    const end = Math.min(frames.length, i + spans);
    const n = end - i;
    let rms = 0, low = 0, mid = 0, high = 0;
    for (let j = i; j < end; j++) {
      rms += frames[j].rms * frames[j].rms;
      low += frames[j].low; mid += frames[j].mid; high += frames[j].high;
    }
    out.push({
      t: +(i * hopSec).toFixed(4),
      rms: +Math.sqrt(rms / n).toFixed(6),
      low: +(low / n).toFixed(6),
      mid: +(mid / n).toFixed(6),
      high: +(high / n).toFixed(6),
    });
  }
  return out;
}

// ── 활용처 3: 사운드 위치 정렬 주파수 지문 ──────────────────────────────────
export function frequencyFingerprint(analysis) {
  const { frames } = analysis;
  const n = frames.length;
  const count = Math.min(FINGERPRINT_BANDS, Math.max(1, n));
  const bands = [];
  for (let b = 0; b < count; b++) {
    const from = Math.floor(b * n / count);
    const to = Math.max(from + 1, Math.floor((b + 1) * n / count));
    let low = 0, mid = 0, high = 0;
    for (let i = from; i < to && i < n; i++) {
      low += frames[i].low; mid += frames[i].mid; high += frames[i].high;
    }
    const k = Math.max(1, to - from);
    bands.push([+(low / k).toFixed(6), +(mid / k).toFixed(6), +(high / k).toFixed(6)]);
  }
  return { hash: fnv1a(JSON.stringify(bands)), size: count, hopSec: analysis.hopSec, bands };
}

// ── 활용처 4: 오디오 검수(노이즈·험·클리핑) — p60 검수 엔진 ──────────────────
export function audioQc(analysis, options = {}) {
  const { frames } = analysis;
  const silenceDb = options.silenceDb ?? -55;
  const clipLevel = options.clipLevel ?? 0.9995;
  const rmsDb = frames.map((f) => f.rmsDb);
  const sorted = [...rmsDb].sort((a, b) => a - b);
  const noiseFloorDb = sorted.length ? sorted[Math.floor(sorted.length * 0.1)] : -120;
  let peakMax = 0; for (const f of frames) if (f.peak > peakMax) peakMax = f.peak;
  const peakDb = frames.length ? toDb(peakMax ** 2) : -120;
  const clippingFrames = frames.filter((f) => f.peak >= clipLevel).map((f) => f.index);
  const lowMedian = median(frames.map((f) => f.lowDb));
  const humDetected = lowMedian > noiseFloorDb + 12;
  const clicks = [];
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].rmsDb - frames[i - 1].rmsDb > 12 && frames[i].rms > 0.05) clicks.push(i);
  }
  const silentFrames = frames.filter((f) => f.rmsDb < silenceDb).map((f) => f.index);
  const issues = [];
  if (clippingFrames.length) issues.push({ code: 'CLIPPING', count: clippingFrames.length, frames: clippingFrames.slice(0, 8) });
  if (humDetected) issues.push({ code: 'HUM', db: +lowMedian.toFixed(2), floorDb: +noiseFloorDb.toFixed(2) });
  if (clicks.length) issues.push({ code: 'CLICK', count: clicks.length, frames: clicks.slice(0, 8) });
  if (silentFrames.length > frames.length / 2) issues.push({ code: 'SILENCE', count: silentFrames.length });
  return {
    noiseFloorDb: +noiseFloorDb.toFixed(2),
    peakFrameDb: +peakDb.toFixed(2),
    humDb: +lowMedian.toFixed(2),
    clippingFrames,
    clipping: clippingFrames.length > 0,
    clicks,
    silentFrames,
    issues,
    passed: issues.length === 0,
  };
}

function median(values) {
  if (!values.length) return -120;
  const s = [...values].sort((a, b) => a - b);
  return s[s.length >> 1];
}

// ── 활용처 5: 사운드 효과 EQ·노이즈 감소(p54) ───────────────────────────────
export function suggestEq(analysis) {
  const { frames } = analysis;
  if (!frames.length) return { low: 0, mid: 0, high: 0, shares: null, reason: 'empty' };
  const avg = (k) => frames.reduce((a, f) => a + f[k], 0) / frames.length;
  const low = avg('low'), mid = avg('mid'), high = avg('high');
  const total = low + mid + high + EPS;
  const target = { low: 0.30, mid: 0.25, high: 0.45 };
  const gain = (energy, ratio) => {
    const d = 10 * Math.log10(ratio / (energy / total + EPS));
    return +Math.max(-9, Math.min(9, d)).toFixed(2);
  };
  return {
    low: gain(low, target.low),
    mid: gain(mid, target.mid),
    high: gain(high, target.high),
    shares: {
      low: +(low / total).toFixed(4),
      mid: +(mid / total).toFixed(4),
      high: +(high / total).toFixed(4),
    },
    reason: 'band-energy-balance',
  };
}

export function suggestNoiseReduction(analysis, options = {}) {
  const qc = audioQc(analysis, options);
  const floor = qc.noiseFloorDb;
  const strength = Math.max(0, Math.min(1, +(((floor + 50) / 30)).toFixed(2)));
  return {
    strength,
    noiseFloorDb: floor,
    humHz: qc.humDb > floor + 12 ? (options.humHz ?? 60) : null,
    reason: strength > 0 ? 'noise-floor' : 'clean',
  };
}

// ── 대역별 프레임(비주얼라이저·에너지곡선 공통 뷰) ──────────────────────────
export function bandFrames(analysis) {
  return analysis.frames.map((f) => ({
    t: f.t,
    low: +f.low.toFixed(6),
    mid: +f.mid.toFixed(6),
    high: +f.high.toFixed(6),
  }));
}

// ── 활용처 6: 비주얼라이저 스펙트럼 바(p63) ────────────────────────────────
// p62 분석 결과(프레임 시각·fftSize·hop·샘플레이트·채널정책)를 그대로 재사용해
// 로그 간격 주파수 밴드별 0..1 진폭을 계산한다. FFT 자체는 computeMagnitudes 를
// 공유하므로 비트검출·에너지·EQ 와 같은 입력이 같은 스펙트럼을 본다.
export const SPECTRUM_CONTRACT = Object.freeze({
  version: 1,
  minHz: 30,
  maxHz: 16000,
  floorDb: -60,
  ceilingDb: -3,
  bandScale: 'log',
});

const SPECTRUM_CACHE = new Map();
const SPECTRUM_CACHE_MAX = 32;

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function resolveSpectrumRange(sampleRate, options) {
  const nyquist = sampleRate / 2;
  const minHz = Math.max(1, Math.min(options.minHz ?? SPECTRUM_CONTRACT.minHz, nyquist * 0.5));
  const maxDefault = Math.min(SPECTRUM_CONTRACT.maxHz, nyquist * 0.95);
  const maxHz = Math.max(minHz * 1.05, Math.min(options.maxHz ?? maxDefault, nyquist * 0.99));
  return { minHz, maxHz };
}

/**
 * p62 analysis + PCM -> 로그 간격 스펙트럼 바 프레임.
 * 반환된 frames[i].bars 는 0..1 Float32Array(길이 barCount)이며,
 * 타임스탬프는 analysis.frames 와 동일(윈도우 중심 = frameIndex * hop / rate).
 */
export function spectrumBars(analysis, samples, options = {}) {
  assertAudio(samples);
  if (!analysis || !Array.isArray(analysis.frames)) {
    throw new TypeError('analysis must be an analyzeAudio() result');
  }
  const sampleRate = analysis.sampleRate ?? 48000;
  const fftSize = analysis.fftSize ?? FFT_ANALYSIS_CONTRACT.fftSize;
  const hop = analysis.hopSamples ?? FFT_ANALYSIS_CONTRACT.hopSamples;
  const barCount = Math.round(Math.min(256, Math.max(4, options.barCount ?? options.bar_count ?? 48)));
  const { minHz, maxHz } = resolveSpectrumRange(sampleRate, options);
  const floorDb = options.floorDb ?? SPECTRUM_CONTRACT.floorDb;
  const ceilingDb = options.ceilingDb ?? SPECTRUM_CONTRACT.ceilingDb;
  const channelPolicy = analysis.channelPolicy ?? FFT_ANALYSIS_CONTRACT.channelPolicy;
  const mono = toMono(samples, channelPolicy);
  const scale = mono instanceof Int16Array ? 1 / 32768 : 1;
  const baseKey = analysis.cacheKey ?? analysisCacheKey(mono, {
    sampleRate,
    fftSize,
    hopSamples: hop,
    channelPolicy,
  });
  const key = `${baseKey}|bars=${barCount}|range=${minHz.toFixed(3)}-${maxHz.toFixed(3)}|db=${floorDb}-${ceilingDb}`;
  const hit = SPECTRUM_CACHE.get(key);
  if (hit) return hit;

  const win = hannWindow(fftSize);
  const scratch = new Float64Array(fftSize);
  const binHz = sampleRate / fftSize;
  const half = fftSize / 2;
  const ratio = Math.pow(maxHz / minHz, 1 / barCount);
  const ranges = [];
  for (let b = 0; b < barCount; b++) {
    const lo = minHz * Math.pow(ratio, b);
    const hi = minHz * Math.pow(ratio, b + 1);
    const from = Math.max(1, Math.floor(lo / binHz));
    const to = Math.max(from, Math.min(half, Math.ceil(hi / binHz)));
    ranges.push([from, to]);
  }
  const span = Math.max(1e-6, ceilingDb - floorDb);
  const total = mono.length;
  const frames = [];
  for (let f = 0; f < analysis.frames.length; f++) {
    const frame = analysis.frames[f];
    const center = frame.centerSample ?? Math.round(frame.t * sampleRate);
    const start = center - (fftSize >> 1);
    for (let i = 0; i < fftSize; i++) {
      const src = start + i;
      const v = src >= 0 && src < total ? mono[src] * scale : 0;
      scratch[i] = v * win[i];
    }
    const mag = computeMagnitudes(scratch, fftSize);
    const bars = new Float32Array(barCount);
    for (let b = 0; b < barCount; b++) {
      const [from, to] = ranges[b];
      let sum = 0;
      let count = 0;
      for (let k = from; k <= to && k < mag.length; k++) {
        sum += mag[k] * mag[k];
        count++;
      }
      const amp = count > 0 ? Math.sqrt(sum / count) / half : 0;
      const db = 20 * Math.log10(Math.max(amp, 1e-7));
      bars[b] = clamp01((db - floorDb) / span);
    }
    frames.push({ t: frame.t, bars, rms: frame.rms ?? 0 });
  }
  const result = {
    contract: SPECTRUM_CONTRACT,
    barCount,
    minHz,
    maxHz,
    floorDb,
    ceilingDb,
    hopSec: analysis.hopSec,
    sampleRate,
    fftSize,
    frameCount: frames.length,
    frames,
    cacheKey: key,
  };
  if (SPECTRUM_CACHE.size >= SPECTRUM_CACHE_MAX) {
    SPECTRUM_CACHE.delete(SPECTRUM_CACHE.keys().next().value);
  }
  SPECTRUM_CACHE.set(key, result);
  return result;
}

export function spectrumCacheSize() {
  return SPECTRUM_CACHE.size;
}
