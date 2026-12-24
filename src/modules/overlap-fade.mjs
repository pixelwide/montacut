// @ts-nocheck
/**
 * Overlap mode: dragging a clip onto another clip automatically applies a
 * non-destructive crossfade transition over the overlap interval.
 *
 * Protocol (mirrors engine/crates/montacut-core/src/overlap.rs):
 * - Both clips receive ordinary `type: "fade"` layers (video + audio for
 *   visual pairs, audio only for audio-only pairs) carrying
 *   `overlapCrossfade: true`, `overlapRole: "out"|"in"`,
 *   `overlapPartnerClipId`, `transition: "crossDissolve"|"crossfade"`.
 * - Canonical `fadeInSeconds`/`fadeOutSeconds` hold the transition length so
 *   existing effect APIs and fade handles can remove/shorten the transition.
 * - The actual transition interval is derived from the current clip ranges,
 *   so moving/trimming clips keeps preview and MP4 aligned.
 */

export const OVERLAP_FLAG_KEY = 'overlapCrossfade';
export const OVERLAP_ROLE_KEY = 'overlapRole';
export const OVERLAP_PARTNER_KEY = 'overlapPartnerClipId';
export const OVERLAP_TRANSITION_KEY = 'transition';
export const OVERLAP_DURATION_KEY = 'overlapDurationSeconds';

export const OVERLAP_ROLES = Object.freeze({ IN: 'in', OUT: 'out' });

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const round6 = (v) => Math.round((Number.isFinite(v) ? v : 0) * 1e6) / 1e6;

function num(v, fallback = 0) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function boolParam(params, key) {
  if (!params || params[key] === undefined) return undefined;
  const v = params[key];
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (['true', '1', 'on', 'yes'].includes(s)) return true;
    if (['false', '0', 'off', 'no'].includes(s)) return false;
  }
  return undefined;
}

function firstParam(params, keys, fallback) {
  for (const key of keys) {
    if (params && params[key] !== undefined) {
      const n = num(params[key], NaN);
      if (Number.isFinite(n)) return n;
    }
  }
  return fallback;
}

export function fpsNumber(fps) {
  if (typeof fps === 'number' && Number.isFinite(fps) && fps > 0) return fps;
  if (isObject(fps)) {
    const n = num(fps.num, 0);
    const d = num(fps.den, 1) || 1;
    if (n > 0 && d > 0) return n / d;
  }
  return 30;
}

export function isOverlapFadeLayer(layer) {
  if (!layer || layer.type !== 'fade') return false;
  const p = layer.params ?? {};
  if (boolParam(p, OVERLAP_FLAG_KEY) === true) return true;
  const transition = String(p[OVERLAP_TRANSITION_KEY] ?? '').trim().toLowerCase();
  return transition === 'crossdissolve' || transition === 'crossfade';
}

export function overlapRole(layer) {
  const raw = String(layer?.params?.[OVERLAP_ROLE_KEY] ?? '').trim().toLowerCase();
  return raw === 'in' || raw === 'out' ? raw : null;
}

export function overlapPartner(layer) {
  const raw = String(layer?.params?.[OVERLAP_PARTNER_KEY] ?? '').trim();
  return raw || null;
}

export function clipFrameRange(clip, fps = 30) {
  if (!clip?.tl_range) return null;
  const f = fpsNumber(fps);
  const s = num(clip.tl_range.start?.num, 0);
  const e = num(clip.tl_range.end?.num, 0);
  const start = Math.round(s);
  const end = Math.round(e);
  if (end <= start) return null;
  return { start, end, durationFrames: end - start, fps: f };
}

function trackForClip(project, clip) {
  return (project?.timeline?.tracks ?? []).find((t) => t.track_id === clip?.track_id) ?? null;
}

function assetForClip(project, clip) {
  return (project?.assets ?? []).find((a) => a.asset_id === clip?.asset_id) ?? null;
}

function isTrackOutputActive(project, track) {
  if (!track) return false;
  const anySolo = (project?.timeline?.tracks ?? []).some((t) => t.solo === true);
  return track.muted !== true && (!anySolo || track.solo === true);
}

function isVisualClip(project, clip) {
  const track = trackForClip(project, clip);
  if (!track || track.kind === 'subtitle' || !isTrackOutputActive(project, track)) return false;
  const asset = assetForClip(project, clip);
  if (!asset || !['video', 'image'].includes(asset.media_kind)) return false;
  const audioTrack = String(track.kind ?? '').startsWith('audio');
  if (asset.media_kind === 'video' && audioTrack && clip.audio_link?.linked_audio_clip_id) {
    return false;
  }
  return true;
}

function isAudioOnlyClip(project, clip) {
  const track = trackForClip(project, clip);
  if (!track || track.kind === 'subtitle' || !isTrackOutputActive(project, track)) return false;
  const asset = assetForClip(project, clip);
  return asset?.media_kind === 'audio';
}

/** All overlapping clip pairs eligible for overlap-mode crossfade. */
export function findOverlapPairs(project) {
  const fps = fpsNumber(project?.timeline?.sequence?.fps);
  const clips = (project?.timeline?.clips ?? [])
    .map((clip, index) => ({ clip, index, range: clipFrameRange(clip, fps) }))
    .filter((r) => r.clip && r.clip.enabled !== false && r.range)
    .sort((a, b) => a.range.start - b.range.start || a.range.end - b.range.end || String(a.clip.clip_id).localeCompare(String(b.clip.clip_id)));
  const pairs = [];
  for (let i = 0; i < clips.length; i += 1) {
    for (let j = i + 1; j < clips.length; j += 1) {
      const a = clips[i];
      const b = clips[j];
      const startFrame = Math.max(a.range.start, b.range.start);
      const endFrame = Math.min(a.range.end, b.range.end);
      if (endFrame <= startFrame) continue;
      const visualPair = isVisualClip(project, a.clip) && isVisualClip(project, b.clip);
      const audioPair = !visualPair && a.clip.track_id === b.clip.track_id &&
        isAudioOnlyClip(project, a.clip) && isAudioOnlyClip(project, b.clip);
      if (!visualPair && !audioPair) continue;
      const aStart = num(a.clip.tl_range.start?.num, 0);
      const bStart = num(b.clip.tl_range.start?.num, 0);
      const aFirst = aStart < bStart || (aStart === bStart && String(a.clip.clip_id) <= String(b.clip.clip_id));
      const outgoing = aFirst ? a.clip : b.clip;
      const incoming = aFirst ? b.clip : a.clip;
      pairs.push({
        outgoingClipId: outgoing.clip_id,
        incomingClipId: incoming.clip_id,
        startFrame,
        endFrame,
        durationFrames: endFrame - startFrame,
        durationSeconds: round6((endFrame - startFrame) / fps),
        visualPair,
        audioPair,
      });
    }
  }
  return pairs;
}

function layerDurationFrames(layer, role, fps) {
  const p = layer?.params ?? {};
  const sec = role === 'out'
    ? firstParam(p, ['fadeOutSeconds', 'fade_out_seconds', 'fadeOut'], 0)
    : firstParam(p, ['fadeInSeconds', 'fade_in_seconds', 'fadeIn'], 0);
  return Math.max(0, Math.round(sec * fps));
}

/** Resolves active paired fade layers into concrete timeline transition intervals. */
export function collectOverlapTransitions(project) {
  const fps = fpsNumber(project?.timeline?.sequence?.fps);
  const clips = project?.timeline?.clips ?? [];
  const byId = new Map(clips.map((c) => [c.clip_id, c]));
  const out = [];
  for (const clip of clips) {
    if (clip.enabled === false) continue;
    const range = clipFrameRange(clip, fps);
    if (!range) continue;
    for (const layer of clip.effects ?? []) {
      if (layer.enabled === false || layer.bypass === true) continue;
      if (!isOverlapFadeLayer(layer) || overlapRole(layer) !== 'out') continue;
      const partnerId = overlapPartner(layer);
      const partner = partnerId ? byId.get(partnerId) : null;
      if (!partner || partner.enabled === false) continue;
      const partnerRange = clipFrameRange(partner, fps);
      if (!partnerRange) continue;
      const inLayer = (partner.effects ?? []).find((l) =>
        l.enabled !== false && l.bypass !== true &&
        l.kind === layer.kind && isOverlapFadeLayer(l) &&
        overlapRole(l) === 'in' && overlapPartner(l) === clip.clip_id
      );
      if (!inLayer) continue;
      const overlapStart = Math.max(range.start, partnerRange.start);
      const overlapEnd = Math.min(range.end, partnerRange.end);
      const overlapLen = overlapEnd - overlapStart;
      if (overlapLen <= 0) continue;
      const outFrames = layerDurationFrames(layer, 'out', fps);
      const inFrames = layerDurationFrames(inLayer, 'in', fps);
      let requested;
      if (outFrames > 0 && inFrames > 0) requested = Math.min(outFrames, inFrames);
      else if (outFrames > 0) requested = outFrames;
      else if (inFrames > 0) requested = inFrames;
      else requested = overlapLen;
      const durationFrames = Math.max(1, Math.min(overlapLen, requested));
      out.push({
        outgoingClipId: clip.clip_id,
        incomingClipId: partner.clip_id,
        kind: layer.kind === 'audio' ? 'audio' : 'video',
        startFrame: overlapStart,
        endFrame: overlapStart + durationFrames,
        durationFrames,
      });
    }
  }
  out.sort((a, b) =>
    a.startFrame - b.startFrame || a.endFrame - b.endFrame ||
    a.outgoingClipId.localeCompare(b.outgoingClipId) ||
    a.incomingClipId.localeCompare(b.incomingClipId) ||
    a.kind.localeCompare(b.kind)
  );
  return out.filter((t, i) => i === 0 || JSON.stringify(t) !== JSON.stringify(out[i - 1]));
}

function sanitizeId(raw) {
  const out = String(raw ?? '').replace(/[^a-zA-Z0-9_-]/g, '_');
  return out || 'clip';
}

function fadeValue(seconds) {
  const v = round6(Math.max(0, num(seconds, 0)));
  return Number.isInteger(v) ? v : String(v);
}

function uniqueId(base, used) {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let n = 2;
  while (used.has(`${base}-${n}`)) n += 1;
  const id = `${base}-${n}`;
  used.add(id);
  return id;
}

function makeLayer(id, kind, role, partnerId, durationSeconds) {
  return {
    id,
    kind,
    type: 'fade',
    enabled: true,
    bypass: false,
    params: {
      fadeInSeconds: role === 'in' ? fadeValue(durationSeconds) : 0,
      fadeOutSeconds: role === 'out' ? fadeValue(durationSeconds) : 0,
      curve: 'linear',
      [OVERLAP_FLAG_KEY]: true,
      [OVERLAP_ROLE_KEY]: role,
      [OVERLAP_PARTNER_KEY]: partnerId,
      [OVERLAP_TRANSITION_KEY]: kind === 'video' ? 'crossDissolve' : 'crossfade',
      [OVERLAP_DURATION_KEY]: fadeValue(durationSeconds),
    },
  };
}

function cloneProject(project) {
  return {
    ...project,
    timeline: {
      ...project.timeline,
      clips: (project.timeline?.clips ?? []).map((clip) => ({
        ...clip,
        effects: (clip.effects ?? []).map((layer) => ({
          ...layer,
          params: { ...(layer.params ?? {}) },
        })),
      })),
    },
  };
}

/** Pure rebuild of overlap crossfade layers from current clip ranges. */
export function syncOverlapLayers(project) {
  const next = cloneProject(project);
  const pairs = findOverlapPairs(next);
  const usedById = new Map();
  for (const clip of next.timeline.clips) {
    clip.effects = (clip.effects ?? []).filter((l) => !isOverlapFadeLayer(l));
    usedById.set(clip.clip_id, new Set(clip.effects.map((l) => l.id)));
  }
  const clipById = new Map(next.timeline.clips.map((c) => [c.clip_id, c]));
  for (const pair of pairs) {
    const outClip = clipById.get(pair.outgoingClipId);
    const inClip = clipById.get(pair.incomingClipId);
    if (!outClip || !inClip) continue;
    const kinds = pair.visualPair ? ['video', 'audio'] : ['audio'];
    for (const kind of kinds) {
      const tag = kind === 'video' ? 'v' : 'a';
      const outId = uniqueId(
        `fx-ovl-${tag}-out-${sanitizeId(pair.incomingClipId)}`,
        usedById.get(outClip.clip_id)
      );
      const inId = uniqueId(
        `fx-ovl-${tag}-in-${sanitizeId(pair.outgoingClipId)}`,
        usedById.get(inClip.clip_id)
      );
      outClip.effects.push(makeLayer(outId, kind, 'out', inClip.clip_id, pair.durationSeconds));
      inClip.effects.push(makeLayer(inId, kind, 'in', outClip.clip_id, pair.durationSeconds));
    }
  }
  return next;
}

/** Pure mode switch: ON syncs active layers, OFF keeps them but bypasses them. */
export function setOverlapModeOnProject(project, enabled) {
  const next = cloneProject(project);
  next.timeline.overlap_mode = Boolean(enabled);
  if (enabled) {
    for (const clip of next.timeline.clips) {
      for (const layer of clip.effects ?? []) {
        if (isOverlapFadeLayer(layer)) layer.enabled = true;
      }
    }
    return syncOverlapLayers(next);
  }
  for (const clip of next.timeline.clips) {
    for (const layer of clip.effects ?? []) {
      if (isOverlapFadeLayer(layer)) layer.enabled = false;
    }
  }
  return next;
}

/** Pure removal of overlap layers from selected clips (or all clips). */
export function clearOverlapLayers(project, clipIds = []) {
  const next = cloneProject(project);
  const selected = new Set(clipIds);
  for (const clip of next.timeline.clips) {
    if (selected.size === 0 || selected.has(clip.clip_id)) {
      clip.effects = (clip.effects ?? []).filter((l) => !isOverlapFadeLayer(l));
    }
  }
  return next;
}

/** Returns the active crossfade transition covering a timeline frame, if any. */
export function overlapTransitionAtFrame(project, timelineFrame, kind = 'video') {
  return collectOverlapTransitions(project).find(
    (t) => t.kind === kind && timelineFrame >= t.startFrame && timelineFrame < t.endFrame
  ) ?? null;
}
