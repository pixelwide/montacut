// MontaCut sound alignment before/after preview pure state module.
// DOM-free, I/O-free, platform-free ESM. All state transitions are pure and
// return new frozen states. Times are milliseconds; negative deltas are valid.

export const AB_PREVIEW_SCHEMA_VERSION = 1;
export const AB_RECIPE_VERSION = 1;
export const AB_SIDES = Object.freeze(['before', 'after']);
export const AB_DECISIONS = Object.freeze(['pending', 'accepted', 'rejected']);
export const DEFAULT_SIDE = 'before';

// Icon-centric UI contract: hosts map these keys to their icon set.
export const AB_ICONS = Object.freeze({
  TOGGLE_BEFORE: 'compare-before',
  TOGGLE_AFTER: 'compare-after',
  ACCEPT: 'check',
  REJECT: 'x',
  RESTORED: 'undo',
  MOVED: 'move',
  UNCHANGED: 'equal',
});

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isNonNegNum = (v) => isNum(v) && v >= 0;
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const isSide = (v) => AB_SIDES.includes(v);
const isDecision = (v) => AB_DECISIONS.includes(v);
const roundMs = (v) => Number(v.toFixed(3));

const failType = (msg) => { throw new TypeError(msg); };
const failRange = (msg) => { throw new RangeError(msg); };
const failSyntax = (msg) => { throw new SyntaxError(msg); };

function normalizeClip(raw, index, seen) {
  if (!isObj(raw)) failType(`clips[${index}] must be an object`);
  if (!isStr(raw.clipId)) failType(`clips[${index}].clipId must be a non-empty string`);
  if (seen.has(raw.clipId)) failRange(`duplicate clipId: ${raw.clipId}`);
  seen.add(raw.clipId);
  if (raw.trackId != null && !isStr(raw.trackId)) {
    failType(`clips[${index}].trackId must be a non-empty string`);
  }
  if (!isNonNegNum(raw.originalStartMs)) {
    failRange(`clips[${index}].originalStartMs must be a finite non-negative number`);
  }
  if (!isNonNegNum(raw.alignedStartMs)) {
    failRange(`clips[${index}].alignedStartMs must be a finite non-negative number`);
  }
  const durationMs = raw.durationMs == null ? 0 : raw.durationMs;
  if (!isNonNegNum(durationMs)) {
    failRange(`clips[${index}].durationMs must be a finite non-negative number`);
  }
  const decision = raw.decision == null ? 'pending' : raw.decision;
  if (!isDecision(decision)) failRange(`clips[${index}].decision invalid: ${String(decision)}`);
  return Object.freeze({
    clipId: raw.clipId,
    trackId: raw.trackId == null ? null : raw.trackId,
    originalStartMs: raw.originalStartMs,
    alignedStartMs: raw.alignedStartMs,
    durationMs,
    deltaMs: roundMs(raw.alignedStartMs - raw.originalStartMs),
    decision,
  });
}

function normalizeState(state) {
  if (!isObj(state)) failType('state must be an object');
  if (state.version !== AB_PREVIEW_SCHEMA_VERSION) {
    failRange(`unsupported ab preview state version: ${String(state.version)}`);
  }
  if (!isSide(state.activeSide)) failRange(`invalid activeSide: ${String(state.activeSide)}`);
  if (!isNonNegNum(state.playheadMs)) failRange('playheadMs must be a finite non-negative number');
  if (!Array.isArray(state.clips)) failType('clips must be an array');
  const seen = new Set();
  const clips = state.clips.map((c, i) => normalizeClip(c, i, seen));
  return Object.freeze({
    version: AB_PREVIEW_SCHEMA_VERSION,
    activeSide: state.activeSide,
    playheadMs: state.playheadMs,
    clips: Object.freeze(clips),
  });
}

export function createAbPreviewState({
  clips,
  activeSide = DEFAULT_SIDE,
  playheadMs = 0,
} = {}) {
  if (!Array.isArray(clips)) failType('clips must be an array');
  if (!isSide(activeSide)) failRange(`invalid activeSide: ${String(activeSide)}`);
  if (!isNonNegNum(playheadMs)) failRange('playheadMs must be a finite non-negative number');
  return normalizeState({
    version: AB_PREVIEW_SCHEMA_VERSION,
    activeSide,
    playheadMs,
    clips,
  });
}

export const normalizeAbPreviewState = normalizeState;

function findClipIndex(state, clipId) {
  if (!isStr(clipId)) failType('clipId must be a non-empty string');
  const idx = state.clips.findIndex((c) => c.clipId === clipId);
  if (idx < 0) failRange(`unknown clipId: ${clipId}`);
  return idx;
}

export function getClip(state, clipId) {
  const s = normalizeState(state);
  return s.clips[findClipIndex(s, clipId)];
}

// "before" always shows the original timeline position.
// "after" shows the aligned position unless the clip was rejected (then restored).
function effectiveStartFor(clip, side) {
  if (side === 'before') return clip.originalStartMs;
  return clip.decision === 'rejected' ? clip.originalStartMs : clip.alignedStartMs;
}

function comparisonRow(clip, side) {
  const effectiveStartMs = effectiveStartFor(clip, side);
  return Object.freeze({
    clipId: clip.clipId,
    trackId: clip.trackId,
    originalStartMs: clip.originalStartMs,
    alignedStartMs: clip.alignedStartMs,
    deltaMs: clip.deltaMs,
    effectiveStartMs,
    appliedDeltaMs: roundMs(effectiveStartMs - clip.originalStartMs),
    decision: clip.decision,
    restored: clip.decision === 'rejected',
    changed: clip.deltaMs !== 0,
  });
}

export function getClipComparison(state, clipId) {
  const s = normalizeState(state);
  const idx = findClipIndex(s, clipId);
  return comparisonRow(s.clips[idx], s.activeSide);
}

export function getClipComparisons(state) {
  const s = normalizeState(state);
  return Object.freeze(s.clips.map((c) => comparisonRow(c, s.activeSide)));
}

export function setActiveSide(state, side) {
  const s = normalizeState(state);
  if (!isSide(side)) failRange(`invalid side: ${String(side)}`);
  if (s.activeSide === side) return s;
  return Object.freeze({ ...s, activeSide: side });
}

export function toggleActiveSide(state) {
  const s = normalizeState(state);
  return Object.freeze({
    ...s,
    activeSide: s.activeSide === 'before' ? 'after' : 'before',
  });
}

export function setPlayhead(state, playheadMs) {
  const s = normalizeState(state);
  if (!isNonNegNum(playheadMs)) failRange('playheadMs must be a finite non-negative number');
  if (s.playheadMs === playheadMs) return s;
  return Object.freeze({ ...s, playheadMs });
}

function withDecision(state, clipId, decision) {
  const s = normalizeState(state);
  const idx = findClipIndex(s, clipId);
  if (s.clips[idx].decision === decision) return s;
  const clips = s.clips.slice();
  clips[idx] = Object.freeze({ ...clips[idx], decision });
  return Object.freeze({ ...s, clips: Object.freeze(clips) });
}

export const acceptClip = (state, clipId) => withDecision(state, clipId, 'accepted');
export const rejectClip = (state, clipId) => withDecision(state, clipId, 'rejected');

function setAllDecisions(state, decision) {
  const s = normalizeState(state);
  if (s.clips.every((c) => c.decision === decision)) return s;
  return Object.freeze({
    ...s,
    clips: Object.freeze(s.clips.map((c) => (c.decision === decision ? c : Object.freeze({ ...c, decision })))),
  });
}

export const acceptAllClips = (state) => setAllDecisions(state, 'accepted');
export const rejectAllClips = (state) => setAllDecisions(state, 'rejected');
export const resetDecisions = (state) => setAllDecisions(state, 'pending');

export function getAbPreviewSummary(state) {
  const s = normalizeState(state);
  const counts = { pending: 0, accepted: 0, rejected: 0 };
  let movedClips = 0;
  let appliedMoves = 0;
  for (const clip of s.clips) {
    counts[clip.decision] += 1;
    if (clip.deltaMs !== 0) {
      movedClips += 1;
      if (clip.decision !== 'rejected') appliedMoves += 1;
    }
  }
  return Object.freeze({
    total: s.clips.length,
    pending: counts.pending,
    accepted: counts.accepted,
    rejected: counts.rejected,
    movedClips,
    appliedMoves,
    restoredClips: counts.rejected,
  });
}

// Icon-centric, text-light UI model for the preview panel.
export function getAbPreviewModel(state) {
  const s = normalizeState(state);
  const nextSide = s.activeSide === 'before' ? 'after' : 'before';
  const summary = getAbPreviewSummary(s);
  const clips = s.clips.map((clip) => {
    const row = comparisonRow(clip, s.activeSide);
    const badgeIcon = clip.decision === 'rejected'
      ? AB_ICONS.RESTORED
      : clip.deltaMs !== 0
        ? AB_ICONS.MOVED
        : AB_ICONS.UNCHANGED;
    return Object.freeze({
      ...row,
      badge: Object.freeze({ icon: badgeIcon }),
      actions: Object.freeze({
        accept: Object.freeze({ icon: AB_ICONS.ACCEPT }),
        reject: Object.freeze({ icon: AB_ICONS.REJECT }),
      }),
    });
  });
  return Object.freeze({
    version: s.version,
    activeSide: s.activeSide,
    playheadMs: s.playheadMs,
    toggle: Object.freeze({
      activeSide: s.activeSide,
      nextSide,
      icon: s.activeSide === 'before' ? AB_ICONS.TOGGLE_BEFORE : AB_ICONS.TOGGLE_AFTER,
      labels: Object.freeze({ before: '전', after: '후' }),
    }),
    clips: Object.freeze(clips),
    summary,
  });
}

// Committed timeline placement after review: rejected clips are restored to
// original positions; accepted and still-pending clips keep the aligned position.
export function getAlignResult(state) {
  const s = normalizeState(state);
  const acceptedClipIds = [];
  const rejectedClipIds = [];
  const pendingClipIds = [];
  const clips = s.clips.map((clip) => {
    if (clip.decision === 'accepted') acceptedClipIds.push(clip.clipId);
    else if (clip.decision === 'rejected') rejectedClipIds.push(clip.clipId);
    else pendingClipIds.push(clip.clipId);
    const row = comparisonRow(clip, 'after');
    return Object.freeze({
      clipId: clip.clipId,
      trackId: clip.trackId,
      startMs: row.effectiveStartMs,
      originalStartMs: clip.originalStartMs,
      alignedStartMs: clip.alignedStartMs,
      deltaMs: clip.deltaMs,
      appliedDeltaMs: row.appliedDeltaMs,
      decision: clip.decision,
      restored: row.restored,
    });
  });
  return Object.freeze({
    activeSide: s.activeSide,
    playheadMs: s.playheadMs,
    clips: Object.freeze(clips),
    acceptedClipIds: Object.freeze(acceptedClipIds),
    rejectedClipIds: Object.freeze(rejectedClipIds),
    pendingClipIds: Object.freeze(pendingClipIds),
  });
}

export function serializeAbPreviewState(state) {
  const s = normalizeState(state);
  return JSON.stringify({
    version: s.version,
    activeSide: s.activeSide,
    playheadMs: s.playheadMs,
    clips: s.clips.map((c) => ({
      clipId: c.clipId,
      trackId: c.trackId,
      originalStartMs: c.originalStartMs,
      alignedStartMs: c.alignedStartMs,
      durationMs: c.durationMs,
      decision: c.decision,
    })),
  });
}

export function parseAbPreviewState(json) {
  let raw;
  if (typeof json === 'string') {
    try {
      raw = JSON.parse(json);
    } catch {
      failSyntax('invalid ab preview JSON');
    }
  } else if (isObj(json)) {
    raw = json;
  } else {
    failType('ab preview state must be a JSON string or object');
  }
  if (!isObj(raw)) failType('ab preview state must be an object');
  return normalizeState(raw);
}

// AI/API command surface. Mirrors the UI transitions exactly.
export function executeAbCommand(state, command) {
  const s = normalizeState(state);
  if (!isObj(command)) failType('command must be an object');
  switch (command.type) {
    case 'toggleSide': return toggleActiveSide(s);
    case 'setSide': return setActiveSide(s, command.side);
    case 'setPlayhead': return setPlayhead(s, command.playheadMs);
    case 'accept': return acceptClip(s, command.clipId);
    case 'reject': return rejectClip(s, command.clipId);
    case 'acceptAll': return acceptAllClips(s);
    case 'rejectAll': return rejectAllClips(s);
    case 'resetDecisions': return resetDecisions(s);
    default: failRange(`unknown command type: ${String(command.type)}`);
  }
}

export function runAbRecipe(state, recipe) {
  let raw = recipe;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      failSyntax('invalid ab preview recipe JSON');
    }
  }
  let steps;
  if (Array.isArray(raw)) {
    steps = raw;
  } else if (isObj(raw)) {
    if (raw.version !== undefined && raw.version !== AB_RECIPE_VERSION) {
      failRange(`unsupported ab preview recipe version: ${String(raw.version)}`);
    }
    if (!Array.isArray(raw.steps)) failType('recipe.steps must be an array');
    steps = raw.steps;
  } else {
    failType('recipe must be an object, array, or JSON string');
  }
  let next = normalizeState(state);
  for (const [i, step] of steps.entries()) {
    if (!isObj(step)) failType(`steps[${i}] must be an object`);
    next = executeAbCommand(next, step);
  }
  return next;
}
