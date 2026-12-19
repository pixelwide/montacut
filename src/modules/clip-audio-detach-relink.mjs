// MontaCut clip audio detach/relink judgment module (pure, DOM-free, Node-free).
// Project shape:
//   { tracks: [{ id, kind: 'video'|'audio', locked? }],
//     clips: [{ id, trackId, start, duration, sourceOffset?, sourceIn?, hasAudio,
//               audioMuted?, kind?, locked?, detachedFrom?, detachedAudioId?, audioDetached? }] }
// All functions are deterministic and never mutate their inputs.

export const AUDIO_DETACH_REASONS = Object.freeze({
  CLIP_NOT_FOUND: 'CLIP_NOT_FOUND',
  TRACK_NOT_FOUND: 'TRACK_NOT_FOUND',
  AUDIO_ONLY_CLIP: 'AUDIO_ONLY_CLIP',
  NO_AUDIO: 'NO_AUDIO',
  ALREADY_DETACHED: 'ALREADY_DETACHED',
  TRACK_LOCKED: 'TRACK_LOCKED',
  CLIP_LOCKED: 'CLIP_LOCKED',
});

export const RELINK_STATUS = Object.freeze({
  ALIGNED: 'aligned',
  MISALIGNED: 'misaligned',
  ORPHAN: 'orphan',
  NOT_DETACHED: 'not-detached',
});

export const RELINK_REASONS = Object.freeze({
  NOT_DETACHED: 'NOT_DETACHED',
  MISSING_ORIGINAL: 'MISSING_ORIGINAL',
  MISSING_AUDIO: 'MISSING_AUDIO',
  MISALIGNED: 'MISALIGNED',
});

// Icon-only badge contract (no text labels) for the simple timeline UI.
export const BADGE_ICONS = Object.freeze({
  DETACHED: 'detach',
  MISALIGNED: 'detach-warning',
  ORPHAN: 'unlink',
});

export const DEFAULT_RELINK_TOLERANCE = 0.05;

export const RECIPE_ACTIONS = Object.freeze({
  CAN_DETACH: 'can-detach',
  PLAN_DETACH: 'plan-detach',
  FIND_PAIRS: 'find-pairs',
  EVALUATE_RELINK: 'evaluate-relink',
  PLAN_RELINK: 'plan-relink',
  APPLY_RELINK: 'apply-relink',
  CLIP_BADGES: 'clip-badges',
});

const EPS = 1e-9;

function fail(code, message, ErrorType = TypeError) {
  const err = new ErrorType(message);
  err.code = code;
  throw err;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateProject(project) {
  if (!isPlainObject(project)) fail('INVALID_PROJECT', 'project must be an object');
  if (!Array.isArray(project.tracks) || !Array.isArray(project.clips)) {
    fail('INVALID_PROJECT', 'project.tracks and project.clips must be arrays');
  }

  const trackIds = new Set();
  for (const track of project.tracks) {
    if (!isPlainObject(track)) fail('INVALID_PROJECT', 'track must be an object');
    if (!isNonEmptyString(track.id)) fail('INVALID_PROJECT', 'track id must be a non-empty string');
    if (track.kind !== 'video' && track.kind !== 'audio') {
      fail('INVALID_PROJECT', `invalid track kind: ${String(track.kind)}`);
    }
    if (track.locked !== undefined && typeof track.locked !== 'boolean') {
      fail('INVALID_PROJECT', `track ${track.id} locked must be boolean`);
    }
    if (trackIds.has(track.id)) fail('INVALID_PROJECT', `duplicate track id: ${track.id}`);
    trackIds.add(track.id);
  }

  const clipIds = new Set();
  for (const clip of project.clips) {
    if (!isPlainObject(clip)) fail('INVALID_PROJECT', 'clip must be an object');
    if (!isNonEmptyString(clip.id)) fail('INVALID_PROJECT', 'clip id must be a non-empty string');
    if (clipIds.has(clip.id)) fail('INVALID_PROJECT', `duplicate clip id: ${clip.id}`);
    clipIds.add(clip.id);
    if (!isNonEmptyString(clip.trackId)) {
      fail('INVALID_PROJECT', `clip ${clip.id} trackId must be a non-empty string`);
    }
    if (!isFiniteNumber(clip.start) || clip.start < 0) {
      fail('INVALID_PROJECT', `clip ${clip.id} start must be a finite number >= 0`);
    }
    if (!isFiniteNumber(clip.duration) || clip.duration <= 0) {
      fail('INVALID_PROJECT', `clip ${clip.id} duration must be a finite number > 0`);
    }
    if (typeof clip.hasAudio !== 'boolean') {
      fail('INVALID_PROJECT', `clip ${clip.id} hasAudio must be boolean`);
    }
    if (clip.audioMuted !== undefined && typeof clip.audioMuted !== 'boolean') {
      fail('INVALID_PROJECT', `clip ${clip.id} audioMuted must be boolean`);
    }
    if (clip.kind !== undefined && clip.kind !== 'video' && clip.kind !== 'audio') {
      fail('INVALID_PROJECT', `clip ${clip.id} kind must be video or audio`);
    }
    if (clip.locked !== undefined && typeof clip.locked !== 'boolean') {
      fail('INVALID_PROJECT', `clip ${clip.id} locked must be boolean`);
    }
    if (clip.sourceOffset !== undefined && (!isFiniteNumber(clip.sourceOffset) || clip.sourceOffset < 0)) {
      fail('INVALID_PROJECT', `clip ${clip.id} sourceOffset must be a finite number >= 0`);
    }
    if (clip.sourceIn !== undefined && (!isFiniteNumber(clip.sourceIn) || clip.sourceIn < 0)) {
      fail('INVALID_PROJECT', `clip ${clip.id} sourceIn must be a finite number >= 0`);
    }
    for (const key of ['detachedFrom', 'detachedAudioId']) {
      const value = clip[key];
      if (value !== undefined && value !== null && !isNonEmptyString(value)) {
        fail('INVALID_PROJECT', `clip ${clip.id} ${key} must be a non-empty string or null`);
      }
    }
    if (clip.audioDetached !== undefined && typeof clip.audioDetached !== 'boolean') {
      fail('INVALID_PROJECT', `clip ${clip.id} audioDetached must be boolean`);
    }
  }

  return project;
}

function normalizeClip(clip) {
  const sourceOffset = clip.sourceOffset !== undefined
    ? clip.sourceOffset
    : (clip.sourceIn !== undefined ? clip.sourceIn : 0);
  return Object.freeze({
    id: clip.id,
    trackId: clip.trackId,
    start: clip.start,
    duration: clip.duration,
    sourceOffset,
    hasAudio: clip.hasAudio,
    audioMuted: clip.audioMuted === true,
    kind: clip.kind ?? null,
    locked: clip.locked === true,
    detachedFrom: clip.detachedFrom ?? null,
    detachedAudioId: clip.detachedAudioId ?? null,
    audioDetached: clip.audioDetached === true,
  });
}

function isAlreadyDetached(clip) {
  return clip.detachedFrom !== null || clip.detachedAudioId !== null || clip.audioDetached;
}

function rangesOverlap(aStart, aDuration, bStart, bDuration) {
  return aStart < bStart + bDuration && bStart < aStart + aDuration;
}

function resolveTolerance(value) {
  if (value === undefined) return DEFAULT_RELINK_TOLERANCE;
  if (!isFiniteNumber(value) || value < 0) {
    fail('INVALID_TOLERANCE', 'tolerance must be a finite number >= 0', RangeError);
  }
  return value;
}

function resolveAnchor(value) {
  if (value === undefined) return 'video';
  if (value !== 'video' && value !== 'audio') {
    fail('INVALID_ANCHOR', "anchor must be 'video' or 'audio'", RangeError);
  }
  return value;
}

function validateOptionsObject(options) {
  if (!isPlainObject(options)) fail('INVALID_OPTIONS', 'options must be an object');
  return options;
}

/** Check whether a clip can be detached into a separate audio clip. */
export function canDetachAudio(project, clipId) {
  validateProject(project);
  if (!isNonEmptyString(clipId)) fail('INVALID_CLIP_ID', 'clipId must be a non-empty string');

  const rawClip = project.clips.find((clip) => clip.id === clipId);
  if (!rawClip) {
    return Object.freeze({ canDetach: false, reason: AUDIO_DETACH_REASONS.CLIP_NOT_FOUND, clipId });
  }
  const track = project.tracks.find((t) => t.id === rawClip.trackId);
  if (!track) {
    return Object.freeze({ canDetach: false, reason: AUDIO_DETACH_REASONS.TRACK_NOT_FOUND, clipId });
  }
  const clip = normalizeClip(rawClip);
  if (isAlreadyDetached(clip)) {
    return Object.freeze({ canDetach: false, reason: AUDIO_DETACH_REASONS.ALREADY_DETACHED, clipId });
  }
  if (track.kind === 'audio' || clip.kind === 'audio') {
    return Object.freeze({ canDetach: false, reason: AUDIO_DETACH_REASONS.AUDIO_ONLY_CLIP, clipId });
  }
  if (!clip.hasAudio) {
    return Object.freeze({ canDetach: false, reason: AUDIO_DETACH_REASONS.NO_AUDIO, clipId });
  }
  if (track.locked === true) {
    return Object.freeze({ canDetach: false, reason: AUDIO_DETACH_REASONS.TRACK_LOCKED, clipId });
  }
  if (clip.locked) {
    return Object.freeze({ canDetach: false, reason: AUDIO_DETACH_REASONS.CLIP_LOCKED, clipId });
  }
  return Object.freeze({ canDetach: true, reason: null, clipId });
}

/** Plan detaching a video clip's audio into an audio-track clip. */
export function planDetachAudio(project, options = {}) {
  validateProject(project);
  validateOptionsObject(options);
  const { clipId, preferredTrackId = null, newTrackId = null } = options;
  if (!isNonEmptyString(clipId)) fail('INVALID_CLIP_ID', 'clipId must be a non-empty string');
  if (preferredTrackId !== null) {
    if (!isNonEmptyString(preferredTrackId)) {
      fail('INVALID_PREFERRED_TRACK', 'preferredTrackId must be a non-empty string or null');
    }
    const preferred = project.tracks.find((t) => t.id === preferredTrackId);
    if (!preferred) fail('INVALID_PREFERRED_TRACK', `preferred track not found: ${preferredTrackId}`);
    if (preferred.kind !== 'audio') {
      fail('INVALID_PREFERRED_TRACK', `preferred track is not audio: ${preferredTrackId}`);
    }
  }
  if (newTrackId !== null) {
    if (!isNonEmptyString(newTrackId)) {
      fail('INVALID_NEW_TRACK_ID', 'newTrackId must be a non-empty string or null');
    }
    if (project.tracks.some((t) => t.id === newTrackId)) {
      fail('INVALID_NEW_TRACK_ID', `newTrackId already exists: ${newTrackId}`);
    }
  }

  const check = canDetachAudio(project, clipId);
  if (!check.canDetach) {
    return Object.freeze({
      ok: false,
      clipId,
      reason: check.reason,
      audioClip: null,
      originalPatch: null,
      muteOriginal: false,
      trackChoice: null,
      badge: null,
    });
  }

  const clip = normalizeClip(project.clips.find((c) => c.id === clipId));
  const audioTracks = project.tracks.filter((t) => t.kind === 'audio');
  const unlockedAudio = audioTracks.filter((t) => t.locked !== true);
  const hasAnyClip = (trackId) => project.clips.some((c) => c.trackId === trackId);
  const isTrackFree = (trackId) => project.clips.every((c) => (
    c.trackId !== trackId || !rangesOverlap(clip.start, clip.duration, c.start, c.duration)
  ));

  let chosenTrackId = null;
  let strategy = null;
  let suggestedTrack = null;

  if (preferredTrackId !== null) {
    const preferred = unlockedAudio.find((t) => t.id === preferredTrackId);
    if (preferred && isTrackFree(preferred.id)) {
      chosenTrackId = preferred.id;
      strategy = 'preferred-track';
    }
  }
  if (chosenTrackId === null) {
    const empty = unlockedAudio.find((t) => !hasAnyClip(t.id));
    if (empty) {
      chosenTrackId = empty.id;
      strategy = 'empty-track';
    }
  }
  if (chosenTrackId === null) {
    const free = unlockedAudio.find((t) => isTrackFree(t.id));
    if (free) {
      chosenTrackId = free.id;
      strategy = 'free-track';
    }
  }
  if (chosenTrackId === null) {
    let id = newTrackId;
    if (id === null) {
      let n = 1;
      do {
        id = `audio-new-${n}`;
        n += 1;
      } while (project.tracks.some((t) => t.id === id));
    }
    chosenTrackId = id;
    strategy = 'new-track';
    suggestedTrack = Object.freeze({ id, kind: 'audio', locked: false });
  }

  const usedClipIds = new Set(project.clips.map((c) => c.id));
  let audioClipId = `detached-audio-${clip.id}`;
  let suffix = 2;
  while (usedClipIds.has(audioClipId)) {
    audioClipId = `detached-audio-${clip.id}-${suffix}`;
    suffix += 1;
  }

  const audioClip = Object.freeze({
    id: audioClipId,
    trackId: chosenTrackId,
    kind: 'audio',
    start: clip.start,
    duration: clip.duration,
    sourceOffset: clip.sourceOffset,
    hasAudio: true,
    audioMuted: false,
    detachedFrom: clip.id,
  });
  const originalPatch = Object.freeze({
    audioMuted: true,
    detachedAudioId: audioClipId,
  });
  const trackChoice = Object.freeze({
    strategy,
    trackId: chosenTrackId,
    suggestedTrack,
  });

  return Object.freeze({
    ok: true,
    clipId,
    reason: null,
    audioClip,
    originalPatch,
    muteOriginal: true,
    trackChoice,
    badge: Object.freeze({ icon: BADGE_ICONS.DETACHED, state: 'detached' }),
  });
}

/** Find detached original/audio pairs and one-sided orphans. */
export function findDetachedPairs(project) {
  validateProject(project);
  const byId = new Map(project.clips.map((clip) => [clip.id, normalizeClip(clip)]));
  const pairs = [];
  const pairByOriginal = new Map();
  const pairByAudio = new Map();

  for (const clip of byId.values()) {
    if (clip.detachedFrom === null) continue;
    const original = byId.get(clip.detachedFrom);
    if (!original || original.id === clip.id) continue;
    if (pairByOriginal.has(original.id) || pairByAudio.has(clip.id)) continue;
    const pair = Object.freeze({
      originalId: original.id,
      audioId: clip.id,
      linkedBy: 'detachedFrom',
      original,
      audio: clip,
    });
    pairs.push(pair);
    pairByOriginal.set(original.id, pair);
    pairByAudio.set(clip.id, pair);
  }

  for (const clip of byId.values()) {
    if (clip.detachedAudioId === null) continue;
    if (pairByOriginal.has(clip.id)) continue;
    const audio = byId.get(clip.detachedAudioId);
    if (!audio || audio.id === clip.id) continue;
    if (pairByAudio.has(audio.id)) continue;
    const pair = Object.freeze({
      originalId: clip.id,
      audioId: audio.id,
      linkedBy: 'detachedAudioId',
      original: clip,
      audio,
    });
    pairs.push(pair);
    pairByOriginal.set(clip.id, pair);
    pairByAudio.set(audio.id, pair);
  }

  const orphans = [];
  for (const clip of byId.values()) {
    if (clip.detachedFrom !== null && !byId.has(clip.detachedFrom) && !pairByAudio.has(clip.id)) {
      orphans.push(Object.freeze({
        kind: 'audio-orphan',
        reason: RELINK_REASONS.MISSING_ORIGINAL,
        originalId: clip.detachedFrom,
        audioId: clip.id,
        clip,
      }));
    }
    if (clip.detachedAudioId !== null && !byId.has(clip.detachedAudioId) && !pairByOriginal.has(clip.id)) {
      orphans.push(Object.freeze({
        kind: 'original-orphan',
        reason: RELINK_REASONS.MISSING_AUDIO,
        originalId: clip.id,
        audioId: clip.detachedAudioId,
        clip,
      }));
    }
  }

  return Object.freeze({
    pairs: Object.freeze(pairs),
    orphans: Object.freeze(orphans),
  });
}

function parseTarget(target) {
  if (typeof target === 'string') {
    if (!isNonEmptyString(target)) fail('INVALID_TARGET', 'target clip id must be a non-empty string');
    return [target];
  }
  if (isPlainObject(target)) {
    const ids = [];
    for (const key of ['clipId', 'originalId', 'audioId']) {
      const value = target[key];
      if (value === undefined || value === null) continue;
      if (!isNonEmptyString(value)) fail('INVALID_TARGET', `target.${key} must be a non-empty string`);
      ids.push(value);
    }
    if (ids.length === 0) fail('INVALID_TARGET', 'target must include clipId, originalId, or audioId');
    return ids;
  }
  fail('INVALID_TARGET', 'target must be a clip id or target object');
}

/** Judge whether a detached pair is aligned, misaligned, or orphaned. */
export function evaluateRelink(project, target, options = {}) {
  validateProject(project);
  validateOptionsObject(options);
  const tolerance = resolveTolerance(options.tolerance);
  const anchor = resolveAnchor(options.anchor);
  const targetIds = new Set(parseTarget(target));
  const { pairs, orphans } = findDetachedPairs(project);

  const pair = pairs.find((p) => targetIds.has(p.originalId) || targetIds.has(p.audioId));
  if (pair) {
    const deltas = Object.freeze({
      start: pair.audio.start - pair.original.start,
      duration: pair.audio.duration - pair.original.duration,
      sourceOffset: pair.audio.sourceOffset - pair.original.sourceOffset,
    });
    const withinTolerance = Math.abs(deltas.start) <= tolerance + EPS
      && Math.abs(deltas.duration) <= tolerance + EPS
      && Math.abs(deltas.sourceOffset) <= tolerance + EPS;

    if (withinTolerance) {
      return Object.freeze({
        ok: true,
        status: RELINK_STATUS.ALIGNED,
        reason: null,
        originalId: pair.originalId,
        audioId: pair.audioId,
        linkedBy: pair.linkedBy,
        tolerance,
        anchor,
        deltas,
        withinTolerance: true,
        realign: null,
        badge: Object.freeze({ icon: BADGE_ICONS.DETACHED, state: 'detached' }),
      });
    }

    const anchorClip = anchor === 'video' ? pair.original : pair.audio;
    const patchClipId = anchor === 'video' ? pair.audioId : pair.originalId;
    const realign = Object.freeze({
      needed: true,
      anchor,
      clipId: patchClipId,
      role: anchor === 'video' ? 'audio' : 'original',
      patch: Object.freeze({
        start: anchorClip.start,
        duration: anchorClip.duration,
        sourceOffset: anchorClip.sourceOffset,
      }),
      delta: deltas,
    });
    return Object.freeze({
      ok: false,
      status: RELINK_STATUS.MISALIGNED,
      reason: RELINK_REASONS.MISALIGNED,
      originalId: pair.originalId,
      audioId: pair.audioId,
      linkedBy: pair.linkedBy,
      tolerance,
      anchor,
      deltas,
      withinTolerance: false,
      realign,
      badge: Object.freeze({ icon: BADGE_ICONS.MISALIGNED, state: 'misaligned' }),
    });
  }

  const orphan = orphans.find((o) => (
    targetIds.has(o.originalId) || targetIds.has(o.audioId) || targetIds.has(o.clip.id)
  ));
  if (orphan) {
    return Object.freeze({
      ok: false,
      status: RELINK_STATUS.ORPHAN,
      reason: orphan.reason,
      orphanKind: orphan.kind,
      originalId: orphan.originalId,
      audioId: orphan.audioId,
      existingClipId: orphan.clip.id,
      tolerance,
      anchor,
      deltas: null,
      withinTolerance: false,
      realign: null,
      badge: Object.freeze({ icon: BADGE_ICONS.ORPHAN, state: 'orphan' }),
    });
  }

  return Object.freeze({
    ok: false,
    status: RELINK_STATUS.NOT_DETACHED,
    reason: RELINK_REASONS.NOT_DETACHED,
    originalId: null,
    audioId: null,
    tolerance,
    anchor,
    deltas: null,
    withinTolerance: false,
    realign: null,
    badge: null,
  });
}

/** Build a pure relink plan: unmute original, clear detach link, remove audio clip. */
export function planRelink(project, target, options = {}) {
  const judgment = evaluateRelink(project, target, options);
  if (judgment.status === RELINK_STATUS.ORPHAN || judgment.status === RELINK_STATUS.NOT_DETACHED) {
    return Object.freeze({
      ok: false,
      status: judgment.status,
      reason: judgment.reason,
      originalId: judgment.originalId,
      audioId: judgment.audioId,
      removeClipIds: Object.freeze([]),
      patches: Object.freeze([]),
      realign: judgment.realign,
      needsRealign: false,
      judgment,
    });
  }

  const originalPatch = { audioMuted: false, detachedAudioId: null };
  if (judgment.status === RELINK_STATUS.MISALIGNED && judgment.anchor === 'audio') {
    originalPatch.start = judgment.realign.patch.start;
    originalPatch.duration = judgment.realign.patch.duration;
    originalPatch.sourceOffset = judgment.realign.patch.sourceOffset;
  }

  return Object.freeze({
    ok: true,
    status: judgment.status,
    reason: judgment.reason,
    originalId: judgment.originalId,
    audioId: judgment.audioId,
    removeClipIds: Object.freeze([judgment.audioId]),
    patches: Object.freeze([
      Object.freeze({ clipId: judgment.originalId, patch: Object.freeze(originalPatch) }),
    ]),
    realign: judgment.realign,
    needsRealign: judgment.status === RELINK_STATUS.MISALIGNED,
    judgment,
  });
}

/** Apply a relink plan without mutating the source project. */
export function applyRelinkPlan(project, plan) {
  validateProject(project);
  if (!isPlainObject(plan) || plan.ok !== true) fail('INVALID_PLAN', 'plan must be an ok relink plan');
  if (!Array.isArray(plan.removeClipIds) || !plan.removeClipIds.every(isNonEmptyString)) {
    fail('INVALID_PLAN', 'plan.removeClipIds must be an array of clip ids');
  }
  if (!Array.isArray(plan.patches)) fail('INVALID_PLAN', 'plan.patches must be an array');

  const clipIds = new Set(project.clips.map((clip) => clip.id));
  const removeIds = new Set(plan.removeClipIds);
  for (const id of removeIds) {
    if (!clipIds.has(id)) fail('INVALID_PLAN', `clip not found: ${id}`);
  }
  const patchById = new Map();
  for (const entry of plan.patches) {
    if (!isPlainObject(entry) || !isNonEmptyString(entry.clipId) || !isPlainObject(entry.patch)) {
      fail('INVALID_PLAN', 'each patch must be { clipId, patch }');
    }
    if (!clipIds.has(entry.clipId)) fail('INVALID_PLAN', `clip not found: ${entry.clipId}`);
    patchById.set(entry.clipId, entry.patch);
  }

  return Object.freeze({
    tracks: project.tracks.map((track) => ({ ...track })),
    clips: project.clips
      .filter((clip) => !removeIds.has(clip.id))
      .map((clip) => {
        const patch = patchById.get(clip.id);
        return patch ? { ...clip, ...patch } : { ...clip };
      }),
  });
}

/** Icon-only badge list for detached, misaligned, and orphaned clips. */
export function computeClipBadges(project, options = {}) {
  validateProject(project);
  validateOptionsObject(options);
  const tolerance = resolveTolerance(options.tolerance);
  const { pairs, orphans } = findDetachedPairs(project);
  const order = new Map(project.clips.map((clip, index) => [clip.id, index]));
  const badges = [];

  for (const pair of pairs) {
    const judgment = evaluateRelink(project, { originalId: pair.originalId }, { tolerance });
    for (const clipId of [pair.originalId, pair.audioId]) {
      badges.push(Object.freeze({
        clipId,
        icon: judgment.badge.icon,
        state: judgment.badge.state,
      }));
    }
  }
  for (const orphan of orphans) {
    badges.push(Object.freeze({
      clipId: orphan.clip.id,
      icon: BADGE_ICONS.ORPHAN,
      state: 'orphan',
    }));
  }

  badges.sort((a, b) => (order.get(a.clipId) ?? 0) - (order.get(b.clipId) ?? 0));
  return Object.freeze(badges);
}

/** AI/API recipe dispatcher: all judgments are callable through one pure entry point. */
export function runDetachRelinkRecipe(project, recipe) {
  validateProject(project);
  if (!isPlainObject(recipe)) fail('INVALID_RECIPE', 'recipe must be an object');
  const { action } = recipe;
  switch (action) {
    case RECIPE_ACTIONS.CAN_DETACH:
      return canDetachAudio(project, recipe.clipId);
    case RECIPE_ACTIONS.PLAN_DETACH:
      return planDetachAudio(project, {
        clipId: recipe.clipId,
        preferredTrackId: recipe.preferredTrackId ?? null,
        newTrackId: recipe.newTrackId ?? null,
      });
    case RECIPE_ACTIONS.FIND_PAIRS:
      return findDetachedPairs(project);
    case RECIPE_ACTIONS.EVALUATE_RELINK:
      return evaluateRelink(project, recipe.target, {
        tolerance: recipe.tolerance,
        anchor: recipe.anchor,
      });
    case RECIPE_ACTIONS.PLAN_RELINK:
      return planRelink(project, recipe.target, {
        tolerance: recipe.tolerance,
        anchor: recipe.anchor,
      });
    case RECIPE_ACTIONS.APPLY_RELINK: {
      const plan = planRelink(project, recipe.target, {
        tolerance: recipe.tolerance,
        anchor: recipe.anchor,
      });
      if (!plan.ok) return Object.freeze({ plan, project: null });
      return Object.freeze({ plan, project: applyRelinkPlan(project, plan) });
    }
    case RECIPE_ACTIONS.CLIP_BADGES:
      return computeClipBadges(project, { tolerance: recipe.tolerance });
    default:
      fail('UNKNOWN_ACTION', `unknown recipe action: ${String(action)}`, RangeError);
  }
}
