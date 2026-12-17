// Pure, DOM-free detach-audio planning module for MontaCut.
// Project shape: { tracks: [{ id, kind: 'video'|'audio' }], clips: [{ id, trackId, start, duration, hasAudio, audioMuted?, linkGroupId? }] }

export const DETACH_MODES = Object.freeze(['mute-original', 'remove-original', 'keep-link']);
const SCHEMA = 'monta.detach-audio-plan';
const VERSION = 1;

function fail(code, message) {
  const err = new Error(message);
  err.code = code;
  throw err;
}

function validateProject(project) {
  if (!project || typeof project !== 'object' || Array.isArray(project)) fail('invalid-project', 'project must be an object');
  if (!Array.isArray(project.tracks) || !Array.isArray(project.clips)) fail('invalid-project', 'tracks and clips must be arrays');
  const trackIds = new Set();
  for (const t of project.tracks) {
    if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !t.id) fail('invalid-project', 'track id required');
    if (t.kind !== 'video' && t.kind !== 'audio') fail('invalid-project', `invalid track kind: ${t.kind}`);
    if (trackIds.has(t.id)) fail('invalid-project', `duplicate track id: ${t.id}`);
    trackIds.add(t.id);
  }
  const clipIds = new Set();
  for (const c of project.clips) {
    if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !c.id) fail('invalid-project', 'clip id required');
    if (clipIds.has(c.id)) fail('invalid-project', `duplicate clip id: ${c.id}`);
    clipIds.add(c.id);
    if (typeof c.trackId !== 'string' || !c.trackId) fail('invalid-project', `clip ${c.id} trackId required`);
    if (!Number.isFinite(c.start) || c.start < 0) fail('invalid-project', `clip ${c.id} invalid start`);
    if (!Number.isFinite(c.duration) || c.duration <= 0) fail('invalid-project', `clip ${c.id} invalid duration`);
    if (typeof c.hasAudio !== 'boolean') fail('invalid-project', `clip ${c.id} hasAudio must be boolean`);
    if (c.audioMuted !== undefined && typeof c.audioMuted !== 'boolean') fail('invalid-project', `clip ${c.id} audioMuted must be boolean`);
    if (c.linkGroupId !== undefined && c.linkGroupId !== null && typeof c.linkGroupId !== 'string') fail('invalid-project', `clip ${c.id} linkGroupId must be string or null`);
  }
  return project;
}

function overlaps(aStart, aDuration, bStart, bDuration) {
  return aStart < bStart + bDuration && bStart < aStart + aDuration;
}

export function canDetachClip(project, clipId) {
  validateProject(project);
  if (typeof clipId !== 'string' || !clipId) fail('invalid-argument', 'clipId must be a non-empty string');
  const clip = project.clips.find(c => c.id === clipId);
  if (!clip) return { canDetach: false, reason: 'clip-not-found' };
  const track = project.tracks.find(t => t.id === clip.trackId);
  if (!track) return { canDetach: false, reason: 'missing-track' };
  if (track.kind !== 'video') return { canDetach: false, reason: 'not-video-track' };
  if (!clip.hasAudio) return { canDetach: false, reason: 'no-audio' };
  return { canDetach: true, reason: null };
}

export function planDetach(project, options = {}) {
  validateProject(project);
  if (!options || typeof options !== 'object' || Array.isArray(options)) fail('invalid-options', 'options must be an object');
  const { clipIds, mode = 'mute-original', targetTrackId = null, autoPlace = true } = options;
  if (!Array.isArray(clipIds)) fail('invalid-options', 'clipIds must be an array');
  if (clipIds.some(id => typeof id !== 'string' || !id)) fail('invalid-options', 'clipIds must be non-empty strings');
  if (!DETACH_MODES.includes(mode)) fail('invalid-mode', `unknown mode: ${mode}`);
  if (targetTrackId !== null && (typeof targetTrackId !== 'string' || !targetTrackId)) fail('invalid-options', 'targetTrackId must be a non-empty string or null');
  if (typeof autoPlace !== 'boolean') fail('invalid-options', 'autoPlace must be boolean');

  const tracksById = new Map(project.tracks.map(t => [t.id, t]));
  const audioTracks = project.tracks.filter(t => t.kind === 'audio');
  if (targetTrackId !== null) {
    const target = tracksById.get(targetTrackId);
    if (!target) fail('invalid-target-track', `target track not found: ${targetTrackId}`);
    if (target.kind !== 'audio') fail('invalid-target-track', `target track is not audio: ${targetTrackId}`);
  }

  const seen = new Set();
  const ids = clipIds.filter(id => (seen.has(id) ? false : (seen.add(id), true)));
  const items = [];
  const conflicts = [];
  const occupancy = new Map(audioTracks.map(t => [t.id, []]));
  for (const c of project.clips) {
    if (occupancy.has(c.trackId)) occupancy.get(c.trackId).push({ start: c.start, duration: c.duration });
  }
  const usedClipIds = new Set(project.clips.map(c => c.id));

  for (const clipId of ids) {
    const check = canDetachClip(project, clipId);
    if (!check.canDetach) {
      conflicts.push({ clipId, code: check.reason });
      continue;
    }
    const clip = project.clips.find(c => c.id === clipId);
    const trackOrder = audioTracks.map(t => t.id);
    const ordered = targetTrackId ? [targetTrackId, ...trackOrder.filter(id => id !== targetTrackId)] : trackOrder;
    const candidates = autoPlace ? ordered : ordered.slice(0, 1);
    let chosen = null;
    let blocked = false;
    for (const tid of candidates) {
      const slots = occupancy.get(tid) ?? [];
      if (slots.every(s => !overlaps(clip.start, clip.duration, s.start, s.duration))) {
        chosen = tid;
        break;
      }
      blocked = true;
    }
    if (!chosen) {
      const code = blocked ? (autoPlace ? 'no-available-track' : 'track-overlap') : 'no-audio-track';
      conflicts.push({ clipId, code });
      continue;
    }

    let newId = `detached-${clip.id}`;
    let n = 2;
    while (usedClipIds.has(newId)) newId = `detached-${clip.id}-${n++}`;
    usedClipIds.add(newId);
    occupancy.get(chosen).push({ start: clip.start, duration: clip.duration });

    const previous = {
      audioMuted: clip.audioMuted ?? false,
      hasAudio: clip.hasAudio,
      linkGroupId: clip.linkGroupId ?? null,
    };
    const linkGroupId = mode === 'keep-link' ? (clip.linkGroupId ?? `link-${clip.id}`) : null;
    const originalPatch = mode === 'remove-original'
      ? { hasAudio: false }
      : mode === 'keep-link'
        ? { audioMuted: true, linkGroupId }
        : { audioMuted: true };
    const audioClip = {
      id: newId,
      trackId: chosen,
      start: clip.start,
      duration: clip.duration,
      hasAudio: true,
      audioMuted: false,
      linkGroupId,
      detachedFrom: clip.id,
    };
    items.push({ clipId, audioClip, originalPatch, previous });
  }

  const inverse = {
    kind: 'detach-audio',
    mode,
    operations: items.map(it => ({
      clipId: it.clipId,
      createdClipId: it.audioClip.id,
      targetTrackId: it.audioClip.trackId,
      previous: { ...it.previous },
    })),
  };
  return { ok: conflicts.length === 0, mode, items, conflicts, inverse };
}

function assertPlan(plan, code) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) fail(code, 'plan must be an object');
  if (!Array.isArray(plan.items) || !Array.isArray(plan.conflicts)) fail(code, 'plan items/conflicts must be arrays');
  if (!plan.inverse || !Array.isArray(plan.inverse.operations)) fail(code, 'plan inverse.operations required');
  if (!DETACH_MODES.includes(plan.mode)) fail(code, 'plan mode invalid');
  for (const it of plan.items) {
    if (!it || typeof it.clipId !== 'string' || !it.audioClip || typeof it.audioClip.id !== 'string' || !it.originalPatch || typeof it.originalPatch !== 'object') fail(code, 'invalid plan item');
  }
  for (const op of plan.inverse.operations) {
    if (!op || typeof op.clipId !== 'string' || typeof op.createdClipId !== 'string' || !op.previous || typeof op.previous !== 'object') fail(code, 'invalid inverse operation');
  }
  return plan;
}

export function applyDetach(project, plan) {
  validateProject(project);
  assertPlan(plan, 'invalid-plan');
  const clips = project.clips.map(c => ({ ...c }));
  const byId = new Map(clips.map(c => [c.id, c]));
  for (const item of plan.items) {
    const orig = byId.get(item.clipId);
    if (!orig) fail('invalid-plan', `clip not found: ${item.clipId}`);
    if (byId.has(item.audioClip.id)) fail('invalid-plan', `audio clip id collision: ${item.audioClip.id}`);
    Object.assign(orig, item.originalPatch);
    const copy = { ...item.audioClip };
    clips.push(copy);
    byId.set(copy.id, copy);
  }
  return { tracks: project.tracks.map(t => ({ ...t })), clips };
}

export function undoDetach(project, plan) {
  validateProject(project);
  assertPlan(plan, 'invalid-plan');
  const removeIds = new Set();
  const restores = new Map();
  for (const op of plan.inverse.operations) {
    if (!project.clips.some(c => c.id === op.createdClipId)) fail('invalid-plan', `created clip not found: ${op.createdClipId}`);
    removeIds.add(op.createdClipId);
    restores.set(op.clipId, op.previous);
  }
  const clips = project.clips
    .filter(c => !removeIds.has(c.id))
    .map(c => {
      const prev = restores.get(c.id);
      if (!prev) return { ...c };
      return {
        ...c,
        hasAudio: prev.hasAudio,
        audioMuted: prev.audioMuted ?? false,
        linkGroupId: prev.linkGroupId ?? null,
      };
    });
  return { tracks: project.tracks.map(t => ({ ...t })), clips };
}

export function serializePlan(plan) {
  assertPlan(plan, 'invalid-plan');
  return JSON.stringify({ schema: SCHEMA, version: VERSION, plan });
}

export function deserializePlan(text) {
  if (typeof text !== 'string' || !text.trim()) fail('invalid-serialized', 'expected non-empty JSON string');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail('invalid-serialized', 'malformed JSON');
  }
  if (!parsed || parsed.schema !== SCHEMA || parsed.version !== VERSION) fail('invalid-serialized', 'unsupported schema or version');
  return assertPlan(parsed.plan, 'invalid-serialized');
}
