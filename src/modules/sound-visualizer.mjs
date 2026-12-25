// @ts-nocheck
/**
 * sound-visualizer.mjs — 몬타컷 사운드 비주얼라이저(p63) 순수 모듈.
 *
 * 기존 파이썬판 FastSoundVisualizer(FFT 분석 → 주파수 밴드 진폭 → 투명 배경
 * 이퀄라이저 바 WebM, 바 개수·색상·피크 홀드)을 몬타컷 전용으로 재설계했다.
 *  - FFT 분석은 p62 공통 엔진(`fft-analysis.mjs`)의 analyzeAudio/spectrumBars/
 *    detectBeats 결과를 그대로 공유한다(독립 FFT 재구현 없음).
 *  - 스타일: bars(이퀄라이저 바), mirror(중앙 미러 바), waveform(파형),
 *    radial(원형 스펙트럼), dots(도트 매트릭스).
 *  - 반응 속도(reactionSpeed), 감도(sensitivity), 피크 홀드(peakHoldMs),
 *    색상·투명도·발광, 미리보기 위치/크기(rect, 0..1 정규화)를 지원한다.
 *  - DOM/IO 의존 없음. 미리보기 캔버스 렌더러(drawVisualizerFrame)와
 *    서버/증거용 RGBA 래스터라이저(rasterizeVisualizerFrame)를 함께 제공한다.
 *  - AI 자율 편집용 레시피(JSON)와 API 요청 빌더를 제공한다.
 */

import {
  analyzeAudio,
  detectBeats,
  getAnalysis,
  spectrumBars,
} from './fft-analysis.mjs';

export const SOUND_VISUALIZER_CONTRACT = Object.freeze({
  version: 1,
  name: 'montacut-sound-visualizer',
  output: 'transparent-webm',
  codec: 'vp9-alpha',
  styles: Object.freeze(['bars', 'mirror', 'waveform', 'radial', 'dots']),
  defaultFps: 30,
});

export const SOUND_VISUALIZER_RECIPE_KIND = 'montacut.sound-visualizer';
export const SOUND_VISUALIZER_RECIPE_VERSION = 1;
export const VISUALIZER_SETTINGS_KEY = 'montacut-sound-visualizer';

export const VISUALIZER_STYLES = Object.freeze([
  Object.freeze({ id: 'bars', labelKo: '이퀄라이저', description: '아래에서 위로 솟는 주파수 바' }),
  Object.freeze({ id: 'mirror', labelKo: '미러 바', description: '중앙 기준 위아래 대칭 바' }),
  Object.freeze({ id: 'waveform', labelKo: '파형', description: '오디오 파형 오실로스코프' }),
  Object.freeze({ id: 'radial', labelKo: '원형', description: '원형 스펙트럼 링' }),
  Object.freeze({ id: 'dots', labelKo: '도트', description: '도트 매트릭스 이퀄라이저' }),
]);

export const VISUALIZER_STYLE_IDS = Object.freeze(VISUALIZER_STYLES.map((s) => s.id));

export const DEFAULT_VISUALIZER_RECT = Object.freeze({ x: 0.14, y: 0.62, w: 0.72, h: 0.26 });

export const DEFAULT_VISUALIZER_OPTIONS = Object.freeze({
  style: 'bars',
  barCount: 48,
  reactionSpeed: 1,
  sensitivity: 1,
  peakHold: true,
  peakHoldMs: 700,
  primaryColor: '#22d3ee',
  secondaryColor: '#a855f7',
  peakColor: '#f8fafc',
  opacity: 1,
  glow: 0.5,
  rect: DEFAULT_VISUALIZER_RECT,
});

const EPS = 1e-9;
const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function finite(v, fallback) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function clamp(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}

function round6(v) {
  return Math.round(v * 1e6) / 1e6;
}

function pick(obj, snake, camel, fallback) {
  if (!isObj(obj)) return fallback;
  if (obj[snake] !== undefined) return obj[snake];
  if (camel !== undefined && obj[camel] !== undefined) return obj[camel];
  return fallback;
}

function pickColor(obj, snake, camel, fallback) {
  const raw = pick(obj, snake, camel, fallback);
  return typeof raw === 'string' && HEX_RE.test(raw.trim()) ? raw.trim().toLowerCase() : fallback;
}

export function normalizeVisualizerRect(input, fallback = DEFAULT_VISUALIZER_RECT) {
  const src = isObj(input) ? input : {};
  const base = isObj(fallback) ? fallback : DEFAULT_VISUALIZER_RECT;
  const read = (...keys) => {
    for (const k of keys) {
      const v = src[k];
      if (typeof v === 'number' && Number.isFinite(v)) return v;
    }
    return undefined;
  };
  const w = clamp(finite(read('w', 'width'), base.w), 0.04, 1);
  const h = clamp(finite(read('h', 'height'), base.h), 0.04, 1);
  const x = clamp(finite(read('x', 'left'), base.x), 0, Math.max(0, 1 - w));
  const y = clamp(finite(read('y', 'top'), base.y), 0, Math.max(0, 1 - h));
  return Object.freeze({ x: round6(x), y: round6(y), w: round6(w), h: round6(h) });
}

/** Normalize visualizer options (camelCase + snake_case aliases, safe clamps). */
export function normalizeVisualizerOptions(input = {}) {
  const src = isObj(input) ? input : {};
  const styleRaw = pick(src, 'style', undefined, DEFAULT_VISUALIZER_OPTIONS.style);
  const style = VISUALIZER_STYLE_IDS.includes(styleRaw) ? styleRaw : DEFAULT_VISUALIZER_OPTIONS.style;
  return Object.freeze({
    style,
    barCount: Math.round(
      clamp(finite(pick(src, 'bar_count', 'barCount', DEFAULT_VISUALIZER_OPTIONS.barCount), 48), 4, 256),
    ),
    reactionSpeed: round6(
      clamp(
        finite(pick(src, 'reaction_speed', 'reactionSpeed', DEFAULT_VISUALIZER_OPTIONS.reactionSpeed), 1),
        0.1,
        4,
      ),
    ),
    sensitivity: round6(
      clamp(finite(pick(src, 'sensitivity', undefined, DEFAULT_VISUALIZER_OPTIONS.sensitivity), 1), 0.1, 4),
    ),
    peakHold: pick(src, 'peak_hold', 'peakHold', DEFAULT_VISUALIZER_OPTIONS.peakHold) !== false,
    peakHoldMs: Math.round(
      clamp(finite(pick(src, 'peak_hold_ms', 'peakHoldMs', DEFAULT_VISUALIZER_OPTIONS.peakHoldMs), 700), 0, 3000),
    ),
    primaryColor: pickColor(src, 'primary_color', 'primaryColor', DEFAULT_VISUALIZER_OPTIONS.primaryColor),
    secondaryColor: pickColor(src, 'secondary_color', 'secondaryColor', DEFAULT_VISUALIZER_OPTIONS.secondaryColor),
    peakColor: pickColor(src, 'peak_color', 'peakColor', DEFAULT_VISUALIZER_OPTIONS.peakColor),
    opacity: round6(clamp(finite(pick(src, 'opacity', undefined, 1), 1), 0.05, 1)),
    glow: round6(clamp(finite(pick(src, 'glow', undefined, 0.5), 0.5), 0, 1)),
    rect: normalizeVisualizerRect(src.rect ?? src.frame_rect ?? src.frameRect, DEFAULT_VISUALIZER_RECT),
  });
}

export function normalizeVisualizerSettings(input = {}) {
  const src = isObj(input) ? input : {};
  const optionsSrc = isObj(src.options) ? src.options : src;
  return Object.freeze({
    enabled: src.enabled !== false && src.enabled !== 0,
    options: normalizeVisualizerOptions(optionsSrc),
  });
}

export function loadVisualizerSettings(storage) {
  try {
    const raw = storage?.getItem?.(VISUALIZER_SETTINGS_KEY);
    if (!raw) return normalizeVisualizerSettings({});
    return normalizeVisualizerSettings(JSON.parse(raw));
  } catch {
    return normalizeVisualizerSettings({});
  }
}

export function saveVisualizerSettings(settings, storage) {
  const normalized = normalizeVisualizerSettings(settings);
  try {
    storage?.setItem?.(VISUALIZER_SETTINGS_KEY, JSON.stringify(normalized));
  } catch {
    /* 저장소 불가 시 메모리 상태만 유지 */
  }
  return normalized;
}

// ── 미리보기 위치/크기 조절(정규화 0..1) ─────────────────────────────────────
export function visualizerRectPixels(rect, width, height) {
  const r = normalizeVisualizerRect(rect);
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  return {
    x: Math.round(r.x * w),
    y: Math.round(r.y * h),
    w: Math.max(1, Math.round(r.w * w)),
    h: Math.max(1, Math.round(r.h * h)),
  };
}

export function moveVisualizerRect(rect, dx, dy, minSize = 0.04) {
  const r = normalizeVisualizerRect(rect);
  const w = Math.max(minSize, r.w);
  const h = Math.max(minSize, r.h);
  return normalizeVisualizerRect({
    x: clamp(r.x + finite(dx, 0), 0, 1 - w),
    y: clamp(r.y + finite(dy, 0), 0, 1 - h),
    w,
    h,
  });
}

const RESIZE_HANDLES = Object.freeze(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']);

export function resizeVisualizerRect(rect, handle, dx, dy, options = {}) {
  const r = normalizeVisualizerRect(rect);
  const h = typeof handle === 'string' ? handle.toLowerCase() : 'se';
  const minW = clamp(finite(options.minW, 0.06), 0.01, 1);
  const minH = clamp(finite(options.minH, 0.06), 0.01, 1);
  const ddx = finite(dx, 0);
  const ddy = finite(dy, 0);
  let left = r.x;
  let top = r.y;
  let right = r.x + r.w;
  let bottom = r.y + r.h;
  if (h.includes('e')) right = clamp(right + ddx, left + minW, 1);
  if (h.includes('w')) left = clamp(left + ddx, 0, right - minW);
  if (h.includes('s')) bottom = clamp(bottom + ddy, top + minH, 1);
  if (h.includes('n')) top = clamp(top + ddy, 0, bottom - minH);
  return normalizeVisualizerRect({ x: left, y: top, w: right - left, h: bottom - top });
}

export function visualizerResizeHandleAt(rect, px, py, hitPx = 10) {
  const r = normalizeVisualizerRect(rect);
  const corners = [
    ['nw', r.x, r.y],
    ['ne', r.x + r.w, r.y],
    ['sw', r.x, r.y + r.h],
    ['se', r.x + r.w, r.y + r.h],
  ];
  for (const [name, x, y] of corners) {
    if (Math.abs(px - x) <= hitPx && Math.abs(py - y) <= hitPx) return name;
  }
  return null;
}

// ── 시퀀스 생성(분석 공유 + 스무딩 + 피크 홀드) ─────────────────────────────
function resolveSpectrum(analysis, samples, options, spectrum) {
  if (spectrum && Array.isArray(spectrum.frames)) return spectrum;
  if (samples) return spectrumBars(analysis, samples, { barCount: options.barCount });
  if (analysis?.frames?.[0]?.bars) {
    return {
      barCount: analysis.frames[0].bars.length,
      hopSec: analysis.hopSec,
      frames: analysis.frames.map((f) => ({
        t: f.t,
        bars: f.bars,
        rms: f.rms ?? 0,
      })),
    };
  }
  throw new TypeError('visualizer sequence needs samples or spectrum frames');
}

function spectrumAtTime(spectrum, timeSec, barCount, out) {
  const frames = spectrum.frames;
  if (!frames.length) {
    for (let i = 0; i < barCount; i++) out[i] = 0;
    return out;
  }
  const hop = spectrum.hopSec || 0.0106666667;
  let idx = Math.round(timeSec / hop);
  idx = clamp(idx, 0, frames.length - 1);
  const a = frames[idx];
  const b = frames[Math.min(frames.length - 1, idx + 1)];
  const ta = a.t;
  const tb = b.t;
  const f = tb > ta + EPS ? clamp((timeSec - ta) / (tb - ta), 0, 1) : 0;
  for (let i = 0; i < barCount; i++) {
    const va = a.bars?.[i] ?? 0;
    const vb = b.bars?.[i] ?? va;
    out[i] = va * (1 - f) + vb * f;
  }
  return out;
}

function beatPulseAt(beatTimes, timeSec) {
  let best = 0;
  for (const bt of beatTimes) {
    const d = timeSec - bt;
    if (d < -0.12 || d > 0.45) continue;
    const width = d >= 0 ? 0.11 : 0.06;
    const v = Math.exp(-(d * d) / (2 * width * width));
    if (v > best) best = v;
  }
  return best;
}

function sampleWaveform(samples, sampleRate, timeSec, count, sensitivity) {
  const out = new Float32Array(count);
  if (!samples || !samples.length) return out;
  const mono = samples.length ? samples : samples;
  const center = Math.round(timeSec * sampleRate);
  const halfWindow = 512;
  const start = center - halfWindow;
  const step = (halfWindow * 2) / Math.max(1, count - 1);
  for (let i = 0; i < count; i++) {
    const pos = start + Math.round(i * step);
    const v = pos >= 0 && pos < mono.length ? mono[pos] : 0;
    out[i] = clamp(v * sensitivity * 1.6, -1, 1);
  }
  return out;
}

/**
 * 분석 결과로 출력 fps 타임라인 전체의 비주얼라이저 프레임을 결정적으로 만든다.
 * 미리보기(재생·스크럽)와 클립 렌더가 같은 프레임 데이터를 공유한다.
 */
export function buildVisualizerSequence(params = {}) {
  const options = normalizeVisualizerOptions(params.options ?? params);
  const analysis = params.analysis;
  if (!analysis || !Array.isArray(analysis.frames)) {
    throw new TypeError('buildVisualizerSequence needs a p62 analysis object');
  }
  const samples = params.samples ?? null;
  const spectrum = resolveSpectrum(analysis, samples, options, params.spectrum);
  const fps = clamp(finite(params.fps, SOUND_VISUALIZER_CONTRACT.defaultFps), 1, 240);
  const analysisDuration = finite(analysis.durationSec, analysis.frames.length ? analysis.frames[analysis.frames.length - 1].t : 0);
  const startSec = Math.max(0, finite(params.startSec, 0));
  const durationSec = Math.max(0, finite(params.durationSec, Math.max(0, analysisDuration - startSec)));
  const frameCount = Math.max(1, Math.round(durationSec * fps));
  const barCount = options.barCount;
  const beatResult = Array.isArray(params.beats) ? null : detectBeats(analysis);
  const beats = Array.isArray(params.beats)
    ? params.beats.map((b) => (typeof b === 'number' ? b : finite(b?.time, finite(b?.time_sec, 0))))
    : beatResult.beats.map((b) => b.time);
  const beatTimes = [...new Set(beats.filter((t) => Number.isFinite(t) && t >= 0))].sort((a, b) => a - b);
  const maxRms = analysis.frames.reduce((m, f) => Math.max(m, finite(f.rms, 0)), 0) || 1;

  const dt = 1 / fps;
  const speed = options.reactionSpeed;
  const attack = 1 - Math.exp(-dt * 22 * speed);
  const release = 1 - Math.exp(-dt * 6 * speed);
  const peakDecay = dt * 0.8 * Math.sqrt(speed);
  const holdFrames = Math.max(0, Math.round((options.peakHoldMs / 1000) * fps));
  const smooth = new Float64Array(barCount);
  const peaks = new Float64Array(barCount);
  const holds = new Int32Array(barCount);
  const raw = new Float64Array(barCount);
  const frames = [];
  const waveformCount = 128;

  for (let i = 0; i < frameCount; i++) {
    const t = startSec + i * dt;
    spectrumAtTime(spectrum, t, barCount, raw);
    const bars = new Float32Array(barCount);
    const peakOut = new Float32Array(barCount);
    for (let b = 0; b < barCount; b++) {
      const target = clamp(raw[b] * options.sensitivity, 0, 1);
      if (i === 0) {
        smooth[b] = target;
        peaks[b] = target;
      } else {
        const k = target > smooth[b] ? attack : release;
        smooth[b] += (target - smooth[b]) * k;
        if (target >= peaks[b]) {
          peaks[b] = target;
          holds[b] = holdFrames;
        } else if (holds[b] > 0) {
          holds[b] -= 1;
        } else {
          peaks[b] = Math.max(smooth[b], peaks[b] - peakDecay);
        }
      }
      bars[b] = round6(clamp(smooth[b], 0, 1));
      peakOut[b] = round6(clamp(peaks[b], 0, 1));
    }
    const analysisIdx = clamp(Math.round(t / (spectrum.hopSec || dt)), 0, Math.max(0, analysis.frames.length - 1));
    const rms = finite(analysis.frames[analysisIdx]?.rms, 0);
    frames.push({
      index: i,
      t: round6(t),
      bars,
      peaks: peakOut,
      energy: round6(clamp(rms / maxRms, 0, 1)),
      beatPulse: round6(beatPulseAt(beatTimes, t)),
      waveform: options.style === 'waveform'
        ? sampleWaveform(samples, analysis.sampleRate ?? 48000, t, waveformCount, options.sensitivity)
        : null,
    });
  }

  return {
    contract: SOUND_VISUALIZER_CONTRACT,
    options,
    fps,
    startSec: round6(startSec),
    durationSec: round6(durationSec),
    frameCount,
    barCount,
    frames,
    beats: beatTimes,
    bpm: beatResult?.bpm ?? 0,
    spectrumCacheKey: spectrum.cacheKey ?? null,
  };
}

export function visualizerFrameIndexAt(sequence, timeSec) {
  const idx = Math.round((finite(timeSec, 0) - sequence.startSec) * sequence.fps);
  return clamp(idx, 0, sequence.frameCount - 1);
}

export function visualizerFrameAt(sequence, timeSec) {
  return sequence.frames[visualizerFrameIndexAt(sequence, timeSec)];
}

/** 스펙트럼만으로 현재 시점의 원시 바 값(0..1)을 얻는다(빠른 미리보기/테스트용). */
export function rawVisualizerBarsAt(spectrum, timeSec, options = {}) {
  const opts = normalizeVisualizerOptions(options);
  const out = new Float64Array(opts.barCount);
  spectrumAtTime(spectrum, finite(timeSec, 0), opts.barCount, out);
  return Float32Array.from(out, (v) => clamp(v * opts.sensitivity, 0, 1));
}

// ── 색상 유틸 ───────────────────────────────────────────────────────────────
export function parseHexColor(hex) {
  let s = typeof hex === 'string' ? hex.trim().replace('#', '') : '';
  if (s.length === 3) s = s.split('').map((c) => c + c).join('');
  if (s.length === 6) s += 'ff';
  if (s.length !== 8 || !/^[0-9a-fA-F]{8}$/.test(s)) return [255, 255, 255, 255];
  return [
    parseInt(s.slice(0, 2), 16),
    parseInt(s.slice(2, 4), 16),
    parseInt(s.slice(4, 6), 16),
    parseInt(s.slice(6, 8), 16),
  ];
}

function lerpColor(a, b, f) {
  const t = clamp(f, 0, 1);
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
    Math.round(a[3] + (b[3] - a[3]) * t),
  ];
}

function rgbaString(c, alpha = 1) {
  return `rgba(${c[0]},${c[1]},${c[2]},${clamp((c[3] / 255) * alpha, 0, 1).toFixed(4)})`;
}

// ── 캔버스 2D 렌더러(미리보기 오버레이) ─────────────────────────────────────
export function drawVisualizerFrame(ctx, frame, options, width, height) {
  const opts = normalizeVisualizerOptions(options);
  const W = Math.max(1, width);
  const H = Math.max(1, height);
  const rect = visualizerRectPixels(opts.rect, W, H);
  const bars = frame?.bars ?? new Float32Array(opts.barCount);
  const peaks = frame?.peaks ?? bars;
  const primary = parseHexColor(opts.primaryColor);
  const secondary = parseHexColor(opts.secondaryColor);
  const peakColor = parseHexColor(opts.peakColor);
  const energy = clamp(finite(frame?.energy, 0), 0, 1);
  const pulse = clamp(finite(frame?.beatPulse, 0), 0, 1);

  ctx.save();
  ctx.clearRect(0, 0, W, H);
  ctx.globalAlpha = opts.opacity;
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();

  const glowPx = Math.max(0, opts.glow) * 14;
  const n = bars.length;

  if (opts.style === 'bars' || opts.style === 'mirror' || opts.style === 'dots') {
    const slot = rect.w / Math.max(1, n);
    const gap = slot * (opts.style === 'dots' ? 0.34 : 0.28);
    const barW = Math.max(1, slot - gap);
    if (opts.style === 'dots') {
      const rows = 8;
      const dotR = Math.max(1, Math.min(barW, rect.h / rows) * 0.32);
      for (let b = 0; b < n; b++) {
        const cx = rect.x + slot * (b + 0.5);
        const lit = bars[b] * rows;
        const peakRow = peaks[b] * rows;
        for (let r = 0; r < rows; r++) {
          const cy = rect.y + rect.h - (r + 0.5) * (rect.h / rows);
          const on = r < lit;
          const isPeak = opts.peakHold && Math.abs(r + 0.5 - peakRow) < 0.55 && peakRow > lit + 0.2;
          if (!on && !isPeak) continue;
          const c = isPeak ? peakColor : lerpColor(primary, secondary, r / (rows - 1));
          if (glowPx > 0 && on) {
            ctx.fillStyle = rgbaString(c, 0.16 * opts.glow + pulse * 0.08);
            ctx.beginPath();
            ctx.arc(cx, cy, dotR * 1.9, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.fillStyle = rgbaString(c, on ? 0.55 + 0.45 * (r + 1) / rows : 0.9);
          ctx.beginPath();
          ctx.arc(cx, cy, dotR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (opts.style === 'mirror') {
      const midY = rect.y + rect.h / 2;
      for (let b = 0; b < n; b++) {
        const x = rect.x + slot * b + gap / 2;
        const h = Math.max(1, bars[b] * (rect.h / 2));
        const grad = ctx.createLinearGradient(0, midY - h, 0, midY + h);
        grad.addColorStop(0, rgbaString(secondary, 0.95));
        grad.addColorStop(0.5, rgbaString(primary, 1));
        grad.addColorStop(1, rgbaString(secondary, 0.95));
        if (glowPx > 0) {
          ctx.shadowColor = rgbaString(primary, 0.7);
          ctx.shadowBlur = glowPx * (0.6 + pulse * 0.6);
        }
        ctx.fillStyle = grad;
        ctx.fillRect(x, midY - h, barW, h * 2);
        ctx.shadowBlur = 0;
        if (opts.peakHold) {
          const ph = Math.max(1, peaks[b] * (rect.h / 2));
          ctx.fillStyle = rgbaString(peakColor, 0.92);
          ctx.fillRect(x, midY - ph - 2, barW, 2);
          ctx.fillRect(x, midY + ph, barW, 2);
        }
      }
    } else {
      for (let b = 0; b < n; b++) {
        const x = rect.x + slot * b + gap / 2;
        const h = Math.max(1, bars[b] * rect.h);
        const y = rect.y + rect.h - h;
        const grad = ctx.createLinearGradient(0, y, 0, rect.y + rect.h);
        grad.addColorStop(0, rgbaString(secondary, 0.98));
        grad.addColorStop(1, rgbaString(primary, 0.98));
        if (glowPx > 0) {
          ctx.shadowColor = rgbaString(primary, 0.75);
          ctx.shadowBlur = glowPx * (0.55 + pulse * 0.7);
        }
        ctx.fillStyle = grad;
        const r = Math.min(barW / 2, 3);
        roundRectPath(ctx, x, y, barW, h, r);
        ctx.fill();
        ctx.shadowBlur = 0;
        if (opts.peakHold && peaks[b] > 0.01) {
          const py = rect.y + rect.h - peaks[b] * rect.h;
          ctx.fillStyle = rgbaString(peakColor, 0.95);
          ctx.fillRect(x, py - 2, barW, 2);
        }
      }
    }
  } else if (opts.style === 'waveform') {
    const wf = frame?.waveform;
    const midY = rect.y + rect.h / 2;
    const amp = rect.h / 2;
    ctx.lineWidth = Math.max(2, Math.min(5, rect.h * 0.045));
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = rgbaString(primary, 0.98);
    if (glowPx > 0) {
      ctx.shadowColor = rgbaString(primary, 0.8);
      ctx.shadowBlur = glowPx * (0.7 + pulse * 0.8);
    }
    ctx.beginPath();
    if (wf && wf.length) {
      for (let i = 0; i < wf.length; i++) {
        const x = rect.x + (rect.w * i) / Math.max(1, wf.length - 1);
        const y = midY + wf[i] * amp;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    } else {
      const cols = 64;
      for (let i = 0; i < cols; i++) {
        const x = rect.x + (rect.w * i) / (cols - 1);
        const v = (bars[i % n] - 0.5) * 2;
        const y = midY + v * amp * 0.8;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = rgbaString(secondary, 0.35 + energy * 0.4);
    ctx.lineWidth = Math.max(1, rect.h * 0.012);
    ctx.beginPath();
    ctx.moveTo(rect.x, midY);
    ctx.lineTo(rect.x + rect.w, midY);
    ctx.stroke();
  } else if (opts.style === 'radial') {
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2;
    const rx = rect.w / 2;
    const ry = rect.h / 2;
    const innerRx = rx * (0.32 + pulse * 0.06);
    const innerRy = ry * (0.32 + pulse * 0.06);
    const outerRx = rx * 0.94;
    const outerRy = ry * 0.94;
    const thickness = Math.max(1.5, (Math.PI * (innerRx + innerRy)) / Math.max(1, n) * 0.58);
    ctx.lineCap = 'round';
    if (glowPx > 0) {
      ctx.shadowColor = rgbaString(primary, 0.75);
      ctx.shadowBlur = glowPx * (0.6 + pulse * 0.7);
    }
    for (let b = 0; b < n; b++) {
      const ang = -Math.PI / 2 + (2 * Math.PI * b) / n;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const c = lerpColor(primary, secondary, bars[b]);
      ctx.strokeStyle = rgbaString(c, 0.98);
      ctx.lineWidth = thickness;
      ctx.beginPath();
      ctx.moveTo(cx + ca * innerRx, cy + sa * innerRy);
      ctx.lineTo(cx + ca * (innerRx + bars[b] * (outerRx - innerRx)), cy + sa * (innerRy + bars[b] * (outerRy - innerRy)));
      ctx.stroke();
      if (opts.peakHold && peaks[b] > 0.02) {
        const px = cx + ca * (innerRx + peaks[b] * (outerRx - innerRx));
        const py = cy + sa * (innerRy + peaks[b] * (outerRy - innerRy));
        ctx.shadowBlur = 0;
        ctx.fillStyle = rgbaString(peakColor, 0.92);
        ctx.beginPath();
        ctx.arc(px, py, thickness * 0.45, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.shadowBlur = 0;
    ctx.strokeStyle = rgbaString(secondary, 0.45 + energy * 0.35);
    ctx.lineWidth = Math.max(1, Math.min(rx, ry) * 0.03);
    ctx.beginPath();
    const ringSeg = 48;
    for (let i = 0; i <= ringSeg; i++) {
      const a = (2 * Math.PI * i) / ringSeg;
      const px = cx + Math.cos(a) * innerRx * 0.72;
      const py = cy + Math.sin(a) * innerRy * 0.72;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  ctx.restore();
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

// ── 순수 RGBA 래스터라이저(서버/증거/테스트, 투명 배경) ─────────────────────
function blendPixel(buf, w, h, x, y, color, alphaScale = 1) {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= w || yi >= h) return;
  const sa = clamp((color[3] / 255) * alphaScale, 0, 1);
  if (sa <= 0) return;
  const i = (yi * w + xi) * 4;
  const da = buf[i + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return;
  buf[i] = Math.round((color[0] * sa + buf[i] * da * (1 - sa)) / outA);
  buf[i + 1] = Math.round((color[1] * sa + buf[i + 1] * da * (1 - sa)) / outA);
  buf[i + 2] = Math.round((color[2] * sa + buf[i + 2] * da * (1 - sa)) / outA);
  buf[i + 3] = Math.round(outA * 255);
}

function fillRectRgba(buf, w, h, x0, y0, rw, rh, color, alphaScale = 1, radius = 0) {
  const xa = Math.max(0, Math.floor(x0));
  const ya = Math.max(0, Math.floor(y0));
  const xb = Math.min(w - 1, Math.ceil(x0 + rw - 1));
  const yb = Math.min(h - 1, Math.ceil(y0 + rh - 1));
  const r = Math.max(0, Math.min(radius, rw / 2, rh / 2));
  for (let y = ya; y <= yb; y++) {
    for (let x = xa; x <= xb; x++) {
      if (r > 0) {
        const px = x + 0.5;
        const py = y + 0.5;
        const cx = clamp(px, x0 + r, x0 + rw - r);
        const cy = clamp(py, y0 + r, y0 + rh - r);
        if ((px - cx) ** 2 + (py - cy) ** 2 > r * r) continue;
      }
      blendPixel(buf, w, h, x, y, color, alphaScale);
    }
  }
}

function fillDiscRgba(buf, w, h, cx, cy, radius, color, alphaScale = 1) {
  const xa = Math.max(0, Math.floor(cx - radius));
  const xb = Math.min(w - 1, Math.ceil(cx + radius));
  const ya = Math.max(0, Math.floor(cy - radius));
  const yb = Math.min(h - 1, Math.ceil(cy + radius));
  const r2 = radius * radius;
  for (let y = ya; y <= yb; y++) {
    for (let x = xa; x <= xb; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= r2) blendPixel(buf, w, h, x, y, color, alphaScale);
    }
  }
}

function drawSegmentRgba(buf, w, h, x0, y0, x1, y1, thickness, color, alphaScale = 1) {
  const half = Math.max(0.5, thickness / 2);
  const xa = Math.max(0, Math.floor(Math.min(x0, x1) - half - 1));
  const xb = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + half + 1));
  const ya = Math.max(0, Math.floor(Math.min(y0, y1) - half - 1));
  const yb = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + half + 1));
  const vx = x1 - x0;
  const vy = y1 - y0;
  const len2 = vx * vx + vy * vy || EPS;
  for (let y = ya; y <= yb; y++) {
    for (let x = xa; x <= xb; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const t = clamp(((px - x0) * vx + (py - y0) * vy) / len2, 0, 1);
      const dx = px - (x0 + t * vx);
      const dy = py - (y0 + t * vy);
      if (dx * dx + dy * dy <= half * half) blendPixel(buf, w, h, x, y, color, alphaScale);
    }
  }
}

/**
 * 프레임 데이터를 투명 배경 RGBA 버퍼로 래스터화한다(0..255).
 * 서버/증거 스크립트에서 PNG/WebM으로 인코딩할 때 사용한다.
 */
export function rasterizeVisualizerFrame(frame, options, width, height) {
  const opts = normalizeVisualizerOptions(options);
  const W = Math.max(1, Math.round(width));
  const H = Math.max(1, Math.round(height));
  const buf = new Uint8ClampedArray(W * H * 4);
  const rect = visualizerRectPixels(opts.rect, W, H);
  const bars = frame?.bars ?? new Float32Array(opts.barCount);
  const peaks = frame?.peaks ?? bars;
  const primary = parseHexColor(opts.primaryColor);
  const secondary = parseHexColor(opts.secondaryColor);
  const peakColor = parseHexColor(opts.peakColor);
  const energy = clamp(finite(frame?.energy, 0), 0, 1);
  const pulse = clamp(finite(frame?.beatPulse, 0), 0, 1);
  const alphaScale = opts.opacity;
  const glow = clamp(opts.glow, 0, 1);
  const n = bars.length;

  if (opts.style === 'bars' || opts.style === 'mirror' || opts.style === 'dots') {
    const slot = rect.w / Math.max(1, n);
    const gap = slot * (opts.style === 'dots' ? 0.34 : 0.28);
    const barW = Math.max(1, slot - gap);
    if (opts.style === 'dots') {
      const rows = 8;
      const dotR = Math.max(1, Math.min(barW, rect.h / rows) * 0.32);
      for (let b = 0; b < n; b++) {
        const cx = rect.x + slot * (b + 0.5);
        const lit = bars[b] * rows;
        const peakRow = peaks[b] * rows;
        for (let r = 0; r < rows; r++) {
          const cy = rect.y + rect.h - (r + 0.5) * (rect.h / rows);
          const on = r < lit;
          const isPeak = opts.peakHold && Math.abs(r + 0.5 - peakRow) < 0.55 && peakRow > lit + 0.2;
          if (!on && !isPeak) continue;
          const c = isPeak ? peakColor : lerpColor(primary, secondary, r / (rows - 1));
          if (glow > 0 && on) fillDiscRgba(buf, W, H, cx, cy, dotR * 1.85, c, alphaScale * (0.14 * glow + pulse * 0.08));
          fillDiscRgba(buf, W, H, cx, cy, dotR, c, alphaScale * (on ? 0.55 + 0.45 * (r + 1) / rows : 0.9));
        }
      }
    } else if (opts.style === 'mirror') {
      const midY = rect.y + rect.h / 2;
      for (let b = 0; b < n; b++) {
        const x = rect.x + slot * b + gap / 2;
        const h = Math.max(1, bars[b] * (rect.h / 2));
        if (glow > 0) fillRectRgba(buf, W, H, x - 2, midY - h - 2, barW + 4, h * 2 + 4, primary, alphaScale * (0.12 * glow + pulse * 0.06), 3);
        for (let y = Math.floor(midY - h); y < Math.ceil(midY + h); y++) {
          const f = Math.abs((y + 0.5 - midY) / Math.max(1, h));
          const c = lerpColor(primary, secondary, f);
          fillRectRgba(buf, W, H, x, y, barW, 1, c, alphaScale);
        }
        if (opts.peakHold) {
          const ph = Math.max(1, peaks[b] * (rect.h / 2));
          fillRectRgba(buf, W, H, x, midY - ph - 2, barW, 2, peakColor, alphaScale);
          fillRectRgba(buf, W, H, x, midY + ph, barW, 2, peakColor, alphaScale);
        }
      }
    } else {
      for (let b = 0; b < n; b++) {
        const x = rect.x + slot * b + gap / 2;
        const h = Math.max(1, bars[b] * rect.h);
        const y = rect.y + rect.h - h;
        if (glow > 0) fillRectRgba(buf, W, H, x - 2, y - 2, barW + 4, h + 4, primary, alphaScale * (0.13 * glow + pulse * 0.07), 4);
        const steps = Math.max(1, Math.ceil(h));
        for (let s = 0; s < steps; s++) {
          const f = s / Math.max(1, steps - 1);
          const c = lerpColor(primary, secondary, f);
          fillRectRgba(buf, W, H, x, y + (h * s) / steps, barW, Math.max(1, h / steps), c, alphaScale, s === steps - 1 ? Math.min(barW / 2, 3) : 0);
        }
        if (opts.peakHold && peaks[b] > 0.01) {
          const py = rect.y + rect.h - peaks[b] * rect.h;
          fillRectRgba(buf, W, H, x, py - 2, barW, 2, peakColor, alphaScale);
        }
      }
    }
  } else if (opts.style === 'waveform') {
    const wf = frame?.waveform;
    const midY = rect.y + rect.h / 2;
    const amp = rect.h / 2;
    const thickness = Math.max(2, Math.min(5, rect.h * 0.045));
    const pts = [];
    if (wf && wf.length) {
      for (let i = 0; i < wf.length; i++) {
        pts.push([rect.x + (rect.w * i) / Math.max(1, wf.length - 1), midY + wf[i] * amp]);
      }
    } else {
      const cols = 64;
      for (let i = 0; i < cols; i++) {
        pts.push([rect.x + (rect.w * i) / (cols - 1), midY + (bars[i % n] - 0.5) * 2 * amp * 0.8]);
      }
    }
    if (glow > 0) {
      for (let i = 1; i < pts.length; i++) {
        drawSegmentRgba(buf, W, H, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], thickness + 5, primary, alphaScale * (0.12 * glow + pulse * 0.06));
      }
    }
    for (let i = 1; i < pts.length; i++) {
      drawSegmentRgba(buf, W, H, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], thickness, primary, alphaScale);
    }
    drawSegmentRgba(buf, W, H, rect.x, midY, rect.x + rect.w, midY, Math.max(1, rect.h * 0.012), secondary, alphaScale * (0.35 + energy * 0.4));
  } else if (opts.style === 'radial') {
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2;
    const rx = rect.w / 2;
    const ry = rect.h / 2;
    const innerRx = rx * (0.32 + pulse * 0.06);
    const innerRy = ry * (0.32 + pulse * 0.06);
    const outerRx = rx * 0.94;
    const outerRy = ry * 0.94;
    const thickness = Math.max(1.5, ((Math.PI * (innerRx + innerRy)) / Math.max(1, n)) * 0.58);
    for (let b = 0; b < n; b++) {
      const ang = -Math.PI / 2 + (2 * Math.PI * b) / n;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const x0 = cx + ca * innerRx;
      const y0 = cy + sa * innerRy;
      const x1 = cx + ca * (innerRx + bars[b] * (outerRx - innerRx));
      const y1 = cy + sa * (innerRy + bars[b] * (outerRy - innerRy));
      const c = lerpColor(primary, secondary, bars[b]);
      if (glow > 0) drawSegmentRgba(buf, W, H, x0, y0, x1, y1, thickness + 5, primary, alphaScale * (0.13 * glow + pulse * 0.06));
      drawSegmentRgba(buf, W, H, x0, y0, x1, y1, thickness, c, alphaScale);
      if (opts.peakHold && peaks[b] > 0.02) {
        const px = cx + ca * (innerRx + peaks[b] * (outerRx - innerRx));
        const py = cy + sa * (innerRy + peaks[b] * (outerRy - innerRy));
        fillDiscRgba(buf, W, H, px, py, thickness * 0.45, peakColor, alphaScale);
      }
    }
    const seg = 48;
    for (let i = 0; i < seg; i++) {
      const a0 = (2 * Math.PI * i) / seg;
      const a1 = (2 * Math.PI * (i + 1)) / seg;
      drawSegmentRgba(
        buf, W, H,
        cx + Math.cos(a0) * innerRx * 0.72, cy + Math.sin(a0) * innerRy * 0.72,
        cx + Math.cos(a1) * innerRx * 0.72, cy + Math.sin(a1) * innerRy * 0.72,
        Math.max(1, Math.min(rx, ry) * 0.03), secondary, alphaScale * (0.45 + energy * 0.35),
      );
    }
  }
  return buf;
}

// ── AI/API 레시피 ───────────────────────────────────────────────────────────
export function normalizeVisualizerRecipe(recipe = {}) {
  const src = isObj(recipe) ? recipe : {};
  const optionSource = {
    ...src,
    ...(isObj(src.options) ? src.options : {}),
  };
  const options = normalizeVisualizerOptions(optionSource);
  const assetId = typeof src.asset_id === 'string' && src.asset_id ? src.asset_id : typeof src.assetId === 'string' && src.assetId ? src.assetId : undefined;
  const clipId = typeof src.clip_id === 'string' && src.clip_id ? src.clip_id : typeof src.clipId === 'string' && src.clipId ? src.clipId : undefined;
  const fpsRaw = src.fps;
  let fps = 30;
  if (typeof fpsRaw === 'number' && Number.isFinite(fpsRaw)) fps = Math.round(clamp(fpsRaw, 1, 120));
  else if (isObj(fpsRaw) && Number.isFinite(fpsRaw.num) && Number.isFinite(fpsRaw.den) && fpsRaw.den > 0) {
    fps = Math.round(clamp(fpsRaw.num / fpsRaw.den, 1, 120));
  }
  const startFrame = Math.round(Math.max(0, finite(pick(src, 'timeline_start_frame', 'timelineStartFrame', 0), 0)));
  const durationRaw = pick(src, 'duration_sec', 'durationSec', null);
  const durationSec = typeof durationRaw === 'number' && Number.isFinite(durationRaw) && durationRaw > 0
    ? round6(clamp(durationRaw, 0.1, 600))
    : null;
  const width = Math.round(clamp(finite(src.width, 0), 0, 16384));
  const height = Math.round(clamp(finite(src.height, 0), 0, 16384));
  return {
    kind: SOUND_VISUALIZER_RECIPE_KIND,
    version: SOUND_VISUALIZER_RECIPE_VERSION,
    ...(assetId ? { asset_id: assetId } : {}),
    ...(clipId ? { clip_id: clipId } : {}),
    style: options.style,
    options,
    timeline_start_frame: startFrame,
    duration_sec: durationSec,
    width: width >= 16 ? width : 0,
    height: height >= 16 ? height : 0,
    fps,
    add_to_timeline: src.add_to_timeline !== false && src.addToTimeline !== false,
    output: 'transparent-webm',
    ...(src.replace_existing === true ? { replace_existing: true } : {}),
  };
}

export function buildVisualizerRecipe(params = {}) {
  return normalizeVisualizerRecipe(params);
}

export function buildVisualizerRenderRequest(params = {}) {
  const recipe = normalizeVisualizerRecipe(params);
  const mm = params.multi_mouse ?? params.multiMouse;
  return mm !== undefined ? { ...recipe, multi_mouse: mm } : recipe;
}

export function summarizeVisualizerSequence(sequence) {
  if (!sequence || !Array.isArray(sequence.frames) || sequence.frames.length === 0) {
    return { ok: false, frameCount: 0, text: '비주얼라이저 프레임 없음' };
  }
  let peakEnergy = 0;
  let maxBar = 0;
  for (const f of sequence.frames) {
    peakEnergy = Math.max(peakEnergy, finite(f.energy, 0));
    for (const v of f.bars) maxBar = Math.max(maxBar, v);
  }
  return {
    ok: true,
    frameCount: sequence.frameCount,
    barCount: sequence.barCount,
    style: sequence.options.style,
    bpm: sequence.bpm,
    peakEnergy: round6(peakEnergy),
    maxBar: round6(maxBar),
    text: `${sequence.options.style} · 바 ${sequence.barCount}개 · ${sequence.frameCount}프레임 · ${sequence.bpm || 0} BPM`,
  };
}

/** 분석 결과 -> UI/API 요약(파일 경로 없이 수치만). */
export function summarizeVisualizerAnalysis(analysis, spectrum) {
  if (!analysis || !Array.isArray(analysis.frames)) {
    return { ok: false, frameCount: 0, text: '분석 결과 없음' };
  }
  const beats = detectBeats(analysis);
  const avg = (k) => analysis.frames.reduce((s, f) => s + finite(f[k], 0), 0) / Math.max(1, analysis.frames.length);
  const low = avg('low');
  const mid = avg('mid');
  const high = avg('high');
  const total = low + mid + high || 1;
  return {
    ok: analysis.frames.length > 0,
    frameCount: analysis.frames.length,
    barCount: spectrum?.barCount ?? 0,
    bpm: beats.bpm ?? 0,
    beatCount: beats.beats.length,
    shares: {
      low: round6(low / total),
      mid: round6(mid / total),
      high: round6(high / total),
    },
    text: `${beats.bpm || 0} BPM · 비트 ${beats.beats.length}개 · 분석 프레임 ${analysis.frames.length}개`,
  };
}

/** 편의: PCM -> p62 분석 + 스펙트럼 (같은 입력이면 캐시 공유). */
export function analyzeForVisualizer(samples, options = {}) {
  const analysisOptions = {
    sampleRate: options.sampleRate ?? 48000,
    channelPolicy: options.channelPolicy,
    ...(options.provider ? { provider: options.provider } : {}),
    ...(options.request ? { request: options.request } : {}),
    ...(options.fftSize ? { fftSize: options.fftSize } : {}),
    ...(options.hopSamples ? { hopSamples: options.hopSamples } : {}),
  };
  const assetId = options.assetId ?? options.provider?.assetId ?? null;
  const analysis = assetId
    ? getAnalysis(assetId, samples, analysisOptions)
    : analyzeAudio(samples, analysisOptions);
  const spectrum = spectrumBars(analysis, samples, {
    barCount: normalizeVisualizerOptions(options).barCount,
  });
  return { analysis, spectrum };
}
