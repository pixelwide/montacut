// @ts-nocheck
/**
 * beat-edit.mjs — pure helpers for beat markers, energy-aware cut planning,
 * and AI/API recipes for beat-synced auto editing.
 *
 * DOM-free, deterministic, no I/O. Times are seconds unless a field is named
 * `frame`. Mirrors the Rust desktop beat host so AI callers and tests share the
 * same option normalization and cut-plan math.
 */

export const BEAT_EDIT_RECIPE_KIND = 'montacut.beat-edit';
export const BEAT_EDIT_RECIPE_VERSION = 1;
export const BEAT_EDIT_ALGORITHM = 'fft-spectral-flux+comb-v1';

export const DEFAULT_BEAT_EDIT_OPTIONS = Object.freeze({
  beat_sync: true,
  energy_strength: 0.6,
  min_clip_sec: 0.5,
  max_clip_sec: 6,
  base_clip_sec: 3.25,
  max_cuts: 500,
  beats_per_bar: 4,
  bpm_min: 60,
  bpm_max: 200,
});

const EPS = 1e-9;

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

function optionValue(obj, snake, camel) {
  if (!isObj(obj)) return undefined;
  if (obj[snake] !== undefined) return obj[snake];
  if (camel !== undefined && obj[camel] !== undefined) return obj[camel];
  return undefined;
}

/** Normalize beat-edit/plan options with safe clamps (same ranges as Rust). */
export function normalizeBeatEditOptions(input = {}) {
  const opts = isObj(input) ? input : {};
  const minClip = clamp(
    finite(optionValue(opts, 'min_clip_sec', 'minClipSec'), DEFAULT_BEAT_EDIT_OPTIONS.min_clip_sec),
    0.2,
    30,
  );
  const maxClip = clamp(
    finite(optionValue(opts, 'max_clip_sec', 'maxClipSec'), DEFAULT_BEAT_EDIT_OPTIONS.max_clip_sec),
    minClip,
    60,
  );
  const baseDefault = clamp((minClip + maxClip) * 0.5, minClip, maxClip);
  const baseClip = clamp(
    finite(optionValue(opts, 'base_clip_sec', 'baseClipSec'), baseDefault),
    minClip,
    maxClip,
  );
  const bpmMin = clamp(
    finite(optionValue(opts, 'bpm_min', 'bpmMin'), DEFAULT_BEAT_EDIT_OPTIONS.bpm_min),
    30,
    240,
  );
  const bpmMax = clamp(
    finite(optionValue(opts, 'bpm_max', 'bpmMax'), DEFAULT_BEAT_EDIT_OPTIONS.bpm_max),
    bpmMin + 1,
    300,
  );
  return Object.freeze({
    beat_sync: optionValue(opts, 'beat_sync', 'beatSync') === undefined
      ? DEFAULT_BEAT_EDIT_OPTIONS.beat_sync
      : Boolean(optionValue(opts, 'beat_sync', 'beatSync')),
    energy_strength: clamp(
      finite(
        optionValue(opts, 'energy_strength', 'energyStrength'),
        DEFAULT_BEAT_EDIT_OPTIONS.energy_strength,
      ),
      0,
      1,
    ),
    min_clip_sec: minClip,
    max_clip_sec: maxClip,
    base_clip_sec: baseClip,
    max_cuts: Math.round(
      clamp(finite(optionValue(opts, 'max_cuts', 'maxCuts'), DEFAULT_BEAT_EDIT_OPTIONS.max_cuts), 1, 2000),
    ),
    beats_per_bar: Math.round(
      clamp(
        finite(optionValue(opts, 'beats_per_bar', 'beatsPerBar'), DEFAULT_BEAT_EDIT_OPTIONS.beats_per_bar),
        1,
        12,
      ),
    ),
    bpm_min: bpmMin,
    bpm_max: bpmMax,
  });
}

/** Linear interpolation of a `{time_sec, energy}` curve. */
export function energyAtTime(curve, timeSec) {
  if (!Array.isArray(curve) || curve.length === 0) return 0.5;
  const t = finite(timeSec, 0);
  if (t <= curve[0].time_sec) return clamp(finite(curve[0].energy, 0.5), 0, 1);
  for (let i = 1; i < curve.length; i += 1) {
    const a = curve[i - 1];
    const b = curve[i];
    if (t <= b.time_sec) {
      const span = b.time_sec - a.time_sec;
      if (span <= EPS) return clamp(finite(a.energy, 0.5), 0, 1);
      const f = clamp((t - a.time_sec) / span, 0, 1);
      return clamp(finite(a.energy, 0.5) * (1 - f) + finite(b.energy, 0.5) * f, 0, 1);
    }
  }
  return clamp(finite(curve[curve.length - 1].energy, 0.5), 0, 1);
}

function normalizeBeatEntry(entry, fps, index) {
  if (typeof entry === 'number') {
    const frame = Math.round(entry * fps);
    return {
      beat_id: `beat_${String(index + 1).padStart(4, '0')}`,
      frame,
      time_sec: entry,
      is_downbeat: false,
      energy: 0.5,
    };
  }
  if (!isObj(entry)) return null;
  const timeSec = finite(entry.time_sec, finite(entry.time, null));
  if (timeSec === null) return null;
  const frame = finite(entry.frame, Math.round(timeSec * fps));
  return {
    beat_id: typeof entry.beat_id === 'string' && entry.beat_id
      ? entry.beat_id
      : `beat_${String(index + 1).padStart(4, '0')}`,
    frame: Math.round(frame),
    time_sec: timeSec,
    is_downbeat: entry.is_downbeat === true || entry.isDownbeat === true,
    energy: clamp(finite(entry.energy, NaN), 0, 1),
  };
}

/**
 * Energy-aware beat-synced cut plan. High energy -> shorter cuts, low energy
 * -> longer cuts, scaled by `energy_strength` (0 disables the adjustment).
 */
export function planEnergyCuts(params = {}) {
  const opts = normalizeBeatEditOptions({
    ...(isObj(params.options) ? params.options : {}),
    beat_sync: params.beat_sync ?? params.beatSync ?? params.options?.beat_sync,
    energy_strength:
      params.energy_strength ?? params.energyStrength ?? params.options?.energy_strength,
    min_clip_sec: params.min_clip_sec ?? params.options?.min_clip_sec,
    max_clip_sec: params.max_clip_sec ?? params.options?.max_clip_sec,
    base_clip_sec: params.base_clip_sec ?? params.options?.base_clip_sec,
  });
  const fps = Math.max(1e-6, finite(params.fps, 30));
  const durationSec = Math.max(0, finite(params.duration_sec, finite(params.durationSec, 0)));
  const durationFrames = finite(
    params.duration_frames,
    finite(params.durationFrames, Math.round(durationSec * fps)),
  );
  const curve = Array.isArray(params.energy_curve)
    ? params.energy_curve
    : Array.isArray(params.energyCurve)
      ? params.energyCurve
      : [];
  const rawBeats = Array.isArray(params.beats) ? params.beats : [];
  const beats = rawBeats
    .map((b, i) => normalizeBeatEntry(b, fps, i))
    .filter(Boolean)
    .sort((a, b) => a.frame - b.frame || a.beat_id.localeCompare(b.beat_id));

  const minFrames = Math.max(1, Math.round(opts.min_clip_sec * fps));
  const cuts = [];
  let lastCutFrame = 0;

  if (opts.beat_sync) {
    for (let i = 0; i < beats.length; i += 1) {
      if (cuts.length >= opts.max_cuts) break;
      const beat = beats[i];
      if (beat.frame < minFrames || durationFrames - beat.frame < minFrames) continue;
      const energy = curve.length > 0 ? energyAtTime(curve, beat.time_sec) : beat.energy;
      const factor = 1 + opts.energy_strength * (0.5 - energy) * 1.5;
      const targetSec = clamp(opts.base_clip_sec * factor, opts.min_clip_sec, opts.max_clip_sec);
      const targetFrames = Math.max(minFrames, Math.round(targetSec * fps));
      if (beat.frame - lastCutFrame < targetFrames) continue;
      if (durationFrames - beat.frame < minFrames) continue;
      const reason = opts.energy_strength <= EPS
        ? 'beat'
        : energy >= 0.6
          ? 'energy_high'
          : energy <= 0.4
            ? 'energy_low'
            : 'energy_mid';
      cuts.push({
        frame: beat.frame,
        time_sec: round6(beat.time_sec),
        beat_index: i,
        beat_id: beat.beat_id,
        is_downbeat: beat.is_downbeat,
        energy: round6(energy),
        target_duration_sec: round6(targetSec),
        reason,
      });
      lastCutFrame = beat.frame;
    }
  }

  const durations = [];
  let prev = 0;
  for (const cut of cuts) {
    durations.push(Math.max(0, cut.frame - prev) / fps);
    prev = cut.frame;
  }
  if (durationFrames > prev) durations.push(Math.max(0, durationFrames - prev) / fps);
  const avg = durations.length
    ? durations.reduce((sum, d) => sum + d, 0) / durations.length
    : 0;
  const min = durations.length ? Math.min(...durations) : 0;
  const max = durations.length ? Math.max(...durations) : 0;

  return {
    beat_sync: opts.beat_sync,
    energy_strength: opts.energy_strength,
    min_clip_sec: opts.min_clip_sec,
    max_clip_sec: opts.max_clip_sec,
    base_clip_sec: opts.base_clip_sec,
    total_cuts: cuts.length,
    avg_cut_sec: round6(avg),
    min_cut_sec: round6(min),
    max_cut_sec: round6(max),
    cuts,
    energy_curve: curve,
  };
}

/** Convert analyzed beats to timeline `JsonBeat` markers (strong/weak preserved). */
export function beatMarkersFromAnalysis(analysis, fps) {
  const fpsNum = finite(fps?.num, 30);
  const fpsDen = finite(fps?.den, 1);
  const beats = Array.isArray(analysis?.beats) ? analysis.beats : [];
  const markers = beats.map((beat, index) => {
    const frame = Math.max(0, Math.round(finite(beat.frame, 0)));
    return {
      beat_id: typeof beat.beat_id === 'string' && beat.beat_id
        ? beat.beat_id
        : `beat_auto_${String(frame).padStart(6, '0')}`,
      kind: 'downbeat_grid',
      time: { num: frame, timebase: fpsNum, rate_den: fpsDen },
      bar_index: finite(beat.bar_index, 0),
      beat_in_bar: finite(beat.beat_in_bar, index % 4),
      is_downbeat: Boolean(beat.is_downbeat),
      cut_intent: true,
      source: 'auto',
      human_verified: false,
    };
  });
  return markers;
}

/** Build snap targets (`beat:<id>`) for magnetic snap + razor/cut snapping. */
export function beatSnapTargets(markers, fps) {
  const fpsNum = finite(fps?.num, 30);
  const fpsDen = finite(fps?.den, 1);
  return (Array.isArray(markers) ? markers : [])
    .filter((b) => b && b.beat_id)
    .map((b) => ({
      target_id: `beat:${b.beat_id}`,
      time: b.time && typeof b.time === 'object'
        ? { num: finite(b.time.num, 0), timebase: finite(b.time.timebase, fpsNum), rate_den: finite(b.time.rate_den, fpsDen) }
        : { num: Math.round(finite(b.time, 0) * fpsNum / fpsDen), timebase: fpsNum, rate_den: fpsDen },
      strength: b.is_downbeat ? 'downbeat' : 'weak',
    }));
}

/** Summarize beat analysis for UI/AI text without leaking paths. */
export function summarizeBeatAnalysis(analysis) {
  if (!isObj(analysis)) return { ok: false, text: '분석 결과 없음' };
  const bpm = round6(finite(analysis.bpm, 0));
  const beatCount = finite(analysis.beat_count, Array.isArray(analysis.beats) ? analysis.beats.length : 0);
  const downbeats = finite(
    analysis.downbeat_count,
    (Array.isArray(analysis.beats) ? analysis.beats : []).filter((b) => b.is_downbeat).length,
  );
  const weak = finite(analysis.weak_count, Math.max(0, beatCount - downbeats));
  const confidence = clamp(finite(analysis.bpm_confidence, 0), 0, 1);
  const totalMs = finite(analysis.total_ms, finite(analysis.analysis_ms, 0));
  const stats = isObj(analysis.energy_stats) ? analysis.energy_stats : {};
  return {
    ok: beatCount > 0 && bpm > 0,
    bpm,
    beatCount,
    downbeats,
    weak,
    confidence,
    totalMs: round6(totalMs),
    energyMean: round6(finite(stats.mean, 0)),
    highRatio: round6(finite(stats.high_ratio, 0)),
    lowRatio: round6(finite(stats.low_ratio, 0)),
    text: `${bpm.toFixed(2)} BPM · 비트 ${beatCount}개 (강박 ${downbeats} / 약박 ${weak}) · 신뢰도 ${(confidence * 100).toFixed(0)}% · ${totalMs.toFixed(1)}ms`,
  };
}

function normalizeOperations(operations) {
  if (!Array.isArray(operations)) return [];
  return operations
    .filter(isObj)
    .map((step) => {
      const op = typeof step.op === 'string' ? step.op : step.action;
      return { ...step, op };
    });
}

/** Normalize an AI/API beat-edit recipe (JSON-safe, deterministic). */
export function normalizeBeatEditRecipe(recipe = {}) {
  const src = isObj(recipe) ? recipe : {};
  const options = normalizeBeatEditOptions(isObj(src.options) ? src.options : {});
  const planOptions = normalizeBeatEditOptions({
    ...options,
    ...(isObj(src.plan_options) ? src.plan_options : {}),
  });
  const operations = normalizeOperations(src.operations);
  return {
    kind: BEAT_EDIT_RECIPE_KIND,
    version: BEAT_EDIT_RECIPE_VERSION,
    ...(typeof src.asset_id === 'string' && src.asset_id ? { asset_id: src.asset_id } : {}),
    ...(typeof src.clip_id === 'string' && src.clip_id ? { clip_id: src.clip_id } : {}),
    options: {
      bpm_min: options.bpm_min,
      bpm_max: options.bpm_max,
      beats_per_bar: options.beats_per_bar,
    },
    plan_options: {
      beat_sync: planOptions.beat_sync,
      energy_strength: planOptions.energy_strength,
      min_clip_sec: planOptions.min_clip_sec,
      max_clip_sec: planOptions.max_clip_sec,
      base_clip_sec: planOptions.base_clip_sec,
      max_cuts: planOptions.max_cuts,
    },
    operations,
  };
}

/** Build the standard AI auto-edit beat-sync recipe. */
export function buildBeatSyncEditRecipe(params = {}) {
  const src = isObj(params) ? params : {};
  const opts = normalizeBeatEditOptions(src);
  const operations = normalizeOperations(src.operations);
  const finalOps = operations.length > 0
    ? operations
    : [
        { op: 'analyze' },
        { op: 'apply_markers', replace_auto: src.replace_auto !== false },
        { op: 'plan' },
        ...(src.apply_cuts === false ? [] : [{ op: 'apply_cuts' }]),
      ];
  return normalizeBeatEditRecipe({
    asset_id: src.asset_id ?? src.assetId,
    clip_id: src.clip_id ?? src.clipId,
    options: {
      bpm_min: opts.bpm_min,
      bpm_max: opts.bpm_max,
      beats_per_bar: opts.beats_per_bar,
    },
    plan_options: {
      beat_sync: opts.beat_sync,
      energy_strength: opts.energy_strength,
      min_clip_sec: opts.min_clip_sec,
      max_clip_sec: opts.max_clip_sec,
      base_clip_sec: opts.base_clip_sec,
      max_cuts: opts.max_cuts,
    },
    operations: finalOps,
  });
}

export function buildBeatAnalyzeRequest(params = {}) {
  const src = isObj(params) ? params : {};
  const opts = normalizeBeatEditOptions(src);
  return {
    ...(src.asset_id ? { asset_id: src.asset_id } : {}),
    ...(src.clip_id ? { clip_id: src.clip_id } : {}),
    options: {
      bpm_min: opts.bpm_min,
      bpm_max: opts.bpm_max,
      beats_per_bar: opts.beats_per_bar,
    },
  };
}

export function buildBeatPlanRequest(params = {}) {
  const src = isObj(params) ? params : {};
  const opts = normalizeBeatEditOptions(src);
  return {
    ...(src.asset_id ? { asset_id: src.asset_id } : {}),
    ...(src.clip_id ? { clip_id: src.clip_id } : {}),
    options: {
      bpm_min: opts.bpm_min,
      bpm_max: opts.bpm_max,
      beats_per_bar: opts.beats_per_bar,
    },
    plan_options: {
      beat_sync: opts.beat_sync,
      energy_strength: opts.energy_strength,
      min_clip_sec: opts.min_clip_sec,
      max_clip_sec: opts.max_clip_sec,
      base_clip_sec: opts.base_clip_sec,
      max_cuts: opts.max_cuts,
    },
  };
}

/**
 * Execute a recipe through an injected async/sync transport. The transport is
 * `(recipe) => result` (e.g. POST /api/beat/edit). Pure orchestration for AI.
 */
export async function runBeatEditRecipe(recipe, transport) {
  const normalized = normalizeBeatEditRecipe(recipe);
  if (typeof transport !== 'function') {
    throw new TypeError('transport must be a function');
  }
  return transport(normalized);
}
