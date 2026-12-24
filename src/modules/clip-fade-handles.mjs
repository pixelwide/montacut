// @ts-nocheck
/**
 * Clip corner fade handles <-> non-destructive effect stack `fade` layers.
 *
 * Protocol (see REPORT.md §0):
 * - Canonical owner is the first `kind: audio|video, type: "fade"` layer per kind.
 * - Handles edit fadeInSeconds/fadeOutSeconds/curve on both audio and video
 *   layers together by default; other nested fade layers are left untouched.
 * - Lengths are quantized to clip timeline frame boundaries and stored as
 *   seconds rounded to 6 decimals.
 */
import {
  EFFECT_KINDS,
  createEffectLayer,
  normalizeEffectStack,
} from './effect-stack.mjs';

export const FADE_TYPE = 'fade';
export const FADE_CURVES = Object.freeze(['linear', 'smooth']);
export const DEFAULT_FADE_CURVE = 'linear';
export const FADE_KEYS = Object.freeze({
  in: 'fadeInSeconds',
  out: 'fadeOutSeconds',
  curve: 'curve',
});
const ALIAS_KEYS = Object.freeze({
  in: ['fadeInSeconds', 'fade_in_seconds', 'fadeIn'],
  out: ['fadeOutSeconds', 'fade_out_seconds', 'fadeOut'],
  curve: ['curve', 'fadeCurve', 'fade_curve'],
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round6 = (v) => Math.round((Number.isFinite(v) ? v : 0) * 1e6) / 1e6;

function num(v, fallback = 0) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function firstParam(params, keys) {
  for (const key of keys) {
    if (params && params[key] !== undefined) return params[key];
  }
  return undefined;
}

export function normalizeFadeCurve(raw) {
  return String(raw ?? DEFAULT_FADE_CURVE).trim().toLowerCase() === 'smooth'
    ? 'smooth'
    : DEFAULT_FADE_CURVE;
}

export function formatFadeParamValue(value) {
  const v = round6(Math.max(0, num(value, 0)));
  return Number.isInteger(v) ? v : String(v);
}

export function readFadeParams(layer) {
  const p = layer?.params ?? {};
  const fadeInSeconds = Math.max(0, num(firstParam(p, ALIAS_KEYS.in), 0));
  const fadeOutSeconds = Math.max(0, num(firstParam(p, ALIAS_KEYS.out), 0));
  const curve = normalizeFadeCurve(firstParam(p, ALIAS_KEYS.curve));
  return { fadeInSeconds, fadeOutSeconds, curve };
}

export function findCanonicalFadeLayer(stack, kind) {
  const layers = normalizeEffectStack(stack);
  return layers.find((layer) => layer.kind === kind && layer.type === FADE_TYPE) ?? null;
}

export function getClipFadeState(clip) {
  const stack = normalizeEffectStack(clip?.effects ?? []);
  const audioLayer = findCanonicalFadeLayer(stack, EFFECT_KINDS.AUDIO);
  const videoLayer = findCanonicalFadeLayer(stack, EFFECT_KINDS.VIDEO);
  const primary = audioLayer ?? videoLayer;
  const params = primary ? readFadeParams(primary) : { fadeInSeconds: 0, fadeOutSeconds: 0, curve: DEFAULT_FADE_CURVE };
  return {
    audioLayer,
    videoLayer,
    fadeInSeconds: params.fadeInSeconds,
    fadeOutSeconds: params.fadeOutSeconds,
    curve: params.curve,
    audioEnabled: Boolean(audioLayer && audioLayer.enabled !== false && !audioLayer.bypass),
    videoEnabled: Boolean(videoLayer && videoLayer.enabled !== false && !videoLayer.bypass),
    hasAudioFade: Boolean(audioLayer),
    hasVideoFade: Boolean(videoLayer),
  };
}

export function clipTimelineFrames(clip) {
  return Math.max(0, Math.round(num(clip?.tl_range?.end?.num, 0) - num(clip?.tl_range?.start?.num, 0)));
}

function fpsNumber(fps) {
  if (typeof fps === 'number' && Number.isFinite(fps) && fps > 0) return fps;
  if (fps && typeof fps === 'object') {
    const n = num(fps.num, 0);
    const d = num(fps.den, 1) || 1;
    if (n > 0 && d > 0) return n / d;
  }
  return 30;
}

/** Resolve a handle drag delta into frame-quantized fade lengths (seconds). */
export function resolveFadeHandleDrag({
  clip,
  side,
  initialInSeconds = 0,
  initialOutSeconds = 0,
  deltaPx = 0,
  clipWidthPx = 1,
  fps = 30,
}) {
  if (side !== 'in' && side !== 'out') throw new RangeError(`unknown fade handle side: ${String(side)}`);
  const totalFrames = clipTimelineFrames(clip);
  const fpsVal = fpsNumber(fps);
  const width = Math.max(1, num(clipWidthPx, 1));
  const otherFrames = Math.max(
    0,
    Math.min(totalFrames, Math.round((side === 'in' ? initialOutSeconds : initialInSeconds) * fpsVal)),
  );
  const startFrames = Math.max(
    0,
    Math.min(totalFrames, Math.round((side === 'in' ? initialInSeconds : initialOutSeconds) * fpsVal)),
  );
  const deltaFrames = Math.round((num(deltaPx, 0) / width) * totalFrames);
  const maxFrames = Math.max(0, totalFrames - otherFrames);
  const nextFrames = clamp(startFrames + deltaFrames, 0, maxFrames);
  const nextSec = round6(nextFrames / fpsVal);
  const otherSec = round6(otherFrames / fpsVal);
  return side === 'in'
    ? { fadeInSeconds: nextSec, fadeOutSeconds: otherSec }
    : { fadeInSeconds: otherSec, fadeOutSeconds: nextSec };
}

function nextFadeLayerId(stack, kind) {
  const used = new Set(stack.map((l) => l.id));
  const base = kind === EFFECT_KINDS.VIDEO ? 'fx-fade-video' : 'fx-fade-audio';
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

function withCanonicalFadeParams(params, patch) {
  const base = { ...(params ?? {}) };
  for (const keys of Object.values(ALIAS_KEYS)) {
    for (const key of keys) delete base[key];
  }
  const current = readFadeParams({ params });
  const fadeInSeconds = patch.fadeInSeconds !== undefined ? patch.fadeInSeconds : current.fadeInSeconds;
  const fadeOutSeconds = patch.fadeOutSeconds !== undefined ? patch.fadeOutSeconds : current.fadeOutSeconds;
  const curve = patch.curve !== undefined ? normalizeFadeCurve(patch.curve) : current.curve;
  return {
    ...base,
    fadeInSeconds: formatFadeParamValue(fadeInSeconds),
    fadeOutSeconds: formatFadeParamValue(fadeOutSeconds),
    curve,
  };
}

/**
 * Upsert canonical audio/video fade layers with a params patch.
 * Returns a new effects array; input clip/stack is never mutated.
 */
export function upsertClipFadeLayers(clip, patch = {}, { kinds = ['audio', 'video'], create = true } = {}) {
  let stack = normalizeEffectStack(clip?.effects ?? []).map((layer) => ({ ...layer, params: { ...layer.params } }));
  for (const kind of kinds) {
    if (kind !== EFFECT_KINDS.AUDIO && kind !== EFFECT_KINDS.VIDEO) continue;
    const idx = stack.findIndex((layer) => layer.kind === kind && layer.type === FADE_TYPE);
    if (idx >= 0) {
      stack[idx] = { ...stack[idx], params: withCanonicalFadeParams(stack[idx].params, patch) };
      continue;
    }
    if (!create) continue;
    const params = withCanonicalFadeParams({}, patch);
    const layer = createEffectLayer(
      {
        id: nextFadeLayerId(stack, kind),
        kind,
        type: FADE_TYPE,
        params,
      },
      stack,
    );
    stack = [...stack, layer];
  }
  return stack;
}

export function applyClipFadePatch(clip, patch = {}, options = {}) {
  return { ...clip, effects: upsertClipFadeLayers(clip, patch, options) };
}

export function fadeLayerDisplaySeconds(layer) {
  const p = readFadeParams(layer);
  return { fadeInSeconds: round6(p.fadeInSeconds), fadeOutSeconds: round6(p.fadeOutSeconds), curve: p.curve };
}
