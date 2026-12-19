// nested-compound-ui.mjs — DOM-free nested sequence (compound clip) model + operations.
// All functions are pure: inputs are never mutated; results carry { ok, ... } or reason objects.

export const REASON_CODES = Object.freeze({
  EMPTY_SELECTION: 'EMPTY_SELECTION',
  SINGLE_CLIP: 'SINGLE_CLIP',
  INVALID_SELECTION: 'INVALID_SELECTION',
  UNKNOWN_CLIP: 'UNKNOWN_CLIP',
  MIXED_SEQUENCES: 'MIXED_SEQUENCES',
  MIXED_TRACK_TYPES: 'MIXED_TRACK_TYPES',
  DEPTH_LIMIT: 'DEPTH_LIMIT',
  CIRCULAR_REFERENCE: 'CIRCULAR_REFERENCE',
  INVALID_FRAME: 'INVALID_FRAME',
  OUT_OF_RANGE: 'OUT_OF_RANGE',
  INVALID_CLIP: 'INVALID_CLIP',
  INVALID_SERIALIZATION: 'INVALID_SERIALIZATION',
  INVALID_PREVIEW: 'INVALID_PREVIEW',
  NOT_FOUND: 'NOT_FOUND',
  NOT_COMPOUND: 'NOT_COMPOUND',
  NOT_ON_TIMELINE: 'NOT_ON_TIMELINE',
  NOT_CHILD_COMPOUND: 'NOT_CHILD_COMPOUND',
});

const DEFAULT_SEQUENCE = 'main';
const VERSION = 1;

const reason = (code, message, extra = {}) => ({ code, message, ...extra });
const fail = (code, message, extra = {}) => ({ ok: false, reason: reason(code, message, extra) });

function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value)) out[key] = cloneValue(value[key]);
    return out;
  }
  return value;
}

const seqOf = (clip) => (typeof clip.sequenceId === 'string' && clip.sequenceId ? clip.sequenceId : DEFAULT_SEQUENCE);
const isTrack = (t) => (Number.isInteger(t) && t >= 0) || (typeof t === 'string' && t.length > 0);
const isFrame = (v) => Number.isInteger(v) && v >= 0;

function validateClip(clip, bounds = null) {
  if (!clip || typeof clip !== 'object') return reason(REASON_CODES.INVALID_CLIP, 'clip must be an object');
  if (typeof clip.id !== 'string' || !clip.id) return reason(REASON_CODES.INVALID_CLIP, 'clip.id must be a non-empty string');
  if (!isFrame(clip.start) || !isFrame(clip.end) || clip.end <= clip.start) {
    return reason(REASON_CODES.INVALID_FRAME, 'clip frames must be finite integers with start < end', { clipId: clip.id });
  }
  if (!isTrack(clip.track)) return reason(REASON_CODES.INVALID_CLIP, 'clip.track must be a non-negative integer or non-empty string', { clipId: clip.id });
  if (clip.sequenceId !== undefined && typeof clip.sequenceId !== 'string') {
    return reason(REASON_CODES.INVALID_CLIP, 'clip.sequenceId must be a string', { clipId: clip.id });
  }
  if (bounds) {
    if (clip.start < bounds.start || clip.end > bounds.end) {
      return reason(REASON_CODES.OUT_OF_RANGE, 'clip is outside timeline bounds', { clipId: clip.id, bounds });
    }
  }
  return null;
}

function normalizeSelection(selection) {
  let raw = selection;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) raw = raw.selectedIds ?? raw.ids;
  if (!Array.isArray(raw)) return fail(REASON_CODES.INVALID_SELECTION, 'selection must be an array or { selectedIds }');
  const ids = [];
  const seen = new Set();
  for (const id of raw) {
    if (typeof id !== 'string' || !id) return fail(REASON_CODES.INVALID_SELECTION, 'selection ids must be non-empty strings');
    if (!seen.has(id)) { seen.add(id); ids.push(id); }
  }
  return { ok: true, ids };
}

function clipDepth(clip, compounds) {
  if (clip?.kind === 'compound') {
    const comp = compounds?.[clip.compoundId ?? clip.id];
    if (Number.isInteger(comp?.depth) && comp.depth > 0) return comp.depth;
    if (Number.isInteger(clip.depth) && clip.depth > 0) return clip.depth;
    return 1;
  }
  return Number.isInteger(clip?.depth) && clip.depth > 0 ? clip.depth : 0;
}

export function detectCycle(compounds = {}) {
  const marks = new Map();
  const stack = [];
  const visit = (id) => {
    const mark = marks.get(id);
    if (mark === 1) return stack.slice(stack.indexOf(id)).concat(id);
    if (mark === 2) return null;
    marks.set(id, 1);
    stack.push(id);
    const comp = compounds[id];
    const items = Array.isArray(comp?.items) ? comp.items : [];
    for (const item of items) {
      const c = item?.clip;
      if (c && (c.kind === 'compound' || typeof c.compoundId === 'string')) {
        const kid = typeof c.compoundId === 'string' ? c.compoundId : c.id;
        if (typeof kid === 'string') {
          const cyc = visit(kid);
          if (cyc) return cyc;
        }
      }
    }
    stack.pop();
    marks.set(id, 2);
    return null;
  };
  for (const id of Object.keys(compounds).sort()) {
    const cyc = visit(id);
    if (cyc) return cyc;
  }
  return null;
}

export function createState(clips = [], options = {}) {
  const maxDepth = Number.isInteger(options.maxDepth) && options.maxDepth >= 1 ? options.maxDepth : 3;
  const bounds = options.bounds
    ? { start: options.bounds.start, end: options.bounds.end }
    : null;
  return {
    version: VERSION,
    clips: Array.isArray(clips) ? clips.map(cloneValue) : [],
    compounds: {},
    editStack: [],
    maxDepth,
    nextId: 1,
    bounds,
  };
}

export function validateState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    return fail(REASON_CODES.INVALID_SERIALIZATION, 'state must be an object');
  }
  if (state.version !== VERSION) return fail(REASON_CODES.INVALID_SERIALIZATION, 'unsupported state version');
  if (!Array.isArray(state.clips)) return fail(REASON_CODES.INVALID_SERIALIZATION, 'clips must be an array');
  if (!state.compounds || typeof state.compounds !== 'object' || Array.isArray(state.compounds)) {
    return fail(REASON_CODES.INVALID_SERIALIZATION, 'compounds must be an object map');
  }
  if (!Array.isArray(state.editStack)) return fail(REASON_CODES.INVALID_SERIALIZATION, 'editStack must be an array');
  if (!Number.isInteger(state.maxDepth) || state.maxDepth < 1) return fail(REASON_CODES.INVALID_SERIALIZATION, 'maxDepth must be a positive integer');
  if (!Number.isInteger(state.nextId) || state.nextId < 1) return fail(REASON_CODES.INVALID_SERIALIZATION, 'nextId must be a positive integer');
  const bounds = state.bounds ?? null;
  if (bounds !== null) {
    if (typeof bounds !== 'object' || !isFrame(bounds.start) || !isFrame(bounds.end) || bounds.end < bounds.start) {
      return fail(REASON_CODES.INVALID_SERIALIZATION, 'invalid bounds');
    }
  }
  const clipIds = new Set();
  for (const clip of state.clips) {
    const bad = validateClip(clip, bounds);
    if (bad) return { ok: false, reason: bad };
    if (clipIds.has(clip.id)) return fail(REASON_CODES.INVALID_SERIALIZATION, 'duplicate clip id', { clipId: clip.id });
    clipIds.add(clip.id);
    if (clip.kind === 'compound') {
      const ref = clip.compoundId ?? clip.id;
      if (typeof ref !== 'string' || !state.compounds[ref]) {
        return fail(REASON_CODES.INVALID_SERIALIZATION, 'compound clip references missing compound', { clipId: clip.id });
      }
    }
  }
  for (const [key, comp] of Object.entries(state.compounds)) {
    if (!comp || typeof comp !== 'object' || comp.id !== key || typeof comp.id !== 'string') {
      return fail(REASON_CODES.INVALID_SERIALIZATION, 'invalid compound entry', { compoundId: key });
    }
    if (typeof comp.name !== 'string' || typeof comp.sequenceId !== 'string') {
      return fail(REASON_CODES.INVALID_SERIALIZATION, 'compound name/sequenceId must be strings', { compoundId: key });
    }
    if (!isFrame(comp.start) || !isFrame(comp.end) || comp.end <= comp.start) {
      return fail(REASON_CODES.INVALID_FRAME, 'invalid compound frames', { compoundId: key });
    }
    if (bounds && (comp.start < bounds.start || comp.end > bounds.end)) {
      return fail(REASON_CODES.OUT_OF_RANGE, 'compound is outside timeline bounds', { compoundId: key, bounds });
    }
    if (!isTrack(comp.baseTrack)) return fail(REASON_CODES.INVALID_SERIALIZATION, 'invalid compound baseTrack', { compoundId: key });
    if (!Number.isInteger(comp.depth) || comp.depth < 1 || comp.depth > state.maxDepth) {
      return fail(REASON_CODES.DEPTH_LIMIT, 'compound depth is out of range', { compoundId: key });
    }
    if (!Array.isArray(comp.items) || comp.items.length < 2) {
      return fail(REASON_CODES.INVALID_SERIALIZATION, 'compound items must contain at least two clips', { compoundId: key });
    }
    for (const item of comp.items) {
      if (!item || typeof item !== 'object' || !isFrame(item.offset) || !isFrame(item.duration) || item.duration <= 0) {
        return fail(REASON_CODES.INVALID_SERIALIZATION, 'invalid compound item offset/duration', { compoundId: key });
      }
      if (!Number.isInteger(item.trackOffset)) {
        return fail(REASON_CODES.INVALID_SERIALIZATION, 'invalid compound item trackOffset', { compoundId: key });
      }
      if (!Number.isInteger(item.originalIndex) || item.originalIndex < 0) {
        return fail(REASON_CODES.INVALID_SERIALIZATION, 'invalid compound item originalIndex', { compoundId: key });
      }
      if (!isTrack(item.track)) return fail(REASON_CODES.INVALID_SERIALIZATION, 'invalid compound item track', { compoundId: key });
      const bad = validateClip(item.clip, bounds);
      if (bad) return { ok: false, reason: bad };
      if (item.clipId !== item.clip.id) {
        return fail(REASON_CODES.INVALID_SERIALIZATION, 'compound item clipId mismatch', { compoundId: key });
      }
      if (item.clip.kind === 'compound') {
        const ref = item.clip.compoundId ?? item.clip.id;
        if (typeof ref !== 'string' || !state.compounds[ref]) {
          return fail(REASON_CODES.INVALID_SERIALIZATION, 'compound item references missing compound', { compoundId: key });
        }
      }
    }
  }
  const cycle = detectCycle(state.compounds);
  if (cycle) return fail(REASON_CODES.CIRCULAR_REFERENCE, 'compound graph contains a cycle', { cycle });
  const seenStack = new Set();
  for (let i = 0; i < state.editStack.length; i += 1) {
    const id = state.editStack[i];
    if (typeof id !== 'string' || !state.compounds[id]) {
      return fail(REASON_CODES.INVALID_SERIALIZATION, 'editStack references unknown compound', { compoundId: id });
    }
    if (seenStack.has(id)) return fail(REASON_CODES.CIRCULAR_REFERENCE, 'editStack contains a cycle', { cycle: [...state.editStack, id] });
    seenStack.add(id);
    if (i === 0) {
      const atRoot = state.clips.some((c) => c.kind === 'compound' && (c.compoundId ?? c.id) === id);
      if (!atRoot) return fail(REASON_CODES.INVALID_SERIALIZATION, 'editStack root compound is not on timeline', { compoundId: id });
    } else {
      const parent = state.compounds[state.editStack[i - 1]];
      const isChild = parent.items.some((it) => it.clip?.kind === 'compound' && (it.clip.compoundId ?? it.clip.id) === id);
      if (!isChild) return fail(REASON_CODES.INVALID_SERIALIZATION, 'editStack path is not parent-child', { compoundId: id });
    }
  }
  return { ok: true };
}

function nextCompoundId(state) {
  const taken = new Set([...Object.keys(state.compounds || {}), ...(state.clips || []).map((c) => c.id)]);
  let n = Number.isInteger(state.nextId) && state.nextId >= 1 ? state.nextId : 1;
  while (taken.has(`cmp-${n}`)) n += 1;
  return { id: `cmp-${n}`, nextId: n + 1 };
}

function buildWrapPlan(state, selection, options = {}) {
  if (!state || typeof state !== 'object') return fail(REASON_CODES.INVALID_SELECTION, 'state is required');
  const sel = normalizeSelection(selection);
  if (!sel.ok) return sel;
  const ids = sel.ids;
  if (ids.length === 0) return fail(REASON_CODES.EMPTY_SELECTION, 'selection is empty');
  if (ids.length === 1) return fail(REASON_CODES.SINGLE_CLIP, 'at least two clips are required to wrap', { clipId: ids[0] });

  const compounds = state.compounds || {};
  const cycle = detectCycle(compounds);
  if (cycle) return fail(REASON_CODES.CIRCULAR_REFERENCE, 'compound graph contains a cycle', { cycle });

  const byId = new Map();
  for (const c of state.clips || []) if (c && typeof c.id === 'string' && !byId.has(c.id)) byId.set(c.id, c);

  const selected = [];
  for (const id of ids) {
    const clip = byId.get(id);
    if (!clip) return fail(REASON_CODES.UNKNOWN_CLIP, 'selected clip was not found', { clipId: id });
    selected.push(clip);
  }

  let sequenceId = null;
  let trackType = null;
  let maxChildDepth = 0;
  let minStart = Infinity;
  let maxEnd = -Infinity;
  for (const clip of selected) {
    const bad = validateClip(clip, state.bounds ?? null);
    if (bad) return { ok: false, reason: bad };
    const seq = seqOf(clip);
    if (sequenceId === null) sequenceId = seq;
    else if (sequenceId !== seq) return fail(REASON_CODES.MIXED_SEQUENCES, 'selected clips belong to different sequences', { sequenceId, other: seq });
    const tt = typeof clip.track;
    if (trackType === null) trackType = tt;
    else if (trackType !== tt) return fail(REASON_CODES.MIXED_TRACK_TYPES, 'selected clips mix numeric and string tracks');
    maxChildDepth = Math.max(maxChildDepth, clipDepth(clip, compounds));
    minStart = Math.min(minStart, clip.start);
    maxEnd = Math.max(maxEnd, clip.end);
  }

  const depth = maxChildDepth + 1;
  if (depth > state.maxDepth) {
    return fail(REASON_CODES.DEPTH_LIMIT, 'compound depth limit exceeded', { depth, maxDepth: state.maxDepth });
  }
  const bounds = state.bounds ?? null;
  if (bounds && (minStart < bounds.start || maxEnd > bounds.end)) {
    return fail(REASON_CODES.OUT_OF_RANGE, 'compound range is outside timeline bounds', { bounds });
  }

  let baseTrack;
  if (trackType === 'number') baseTrack = Math.min(...selected.map((c) => c.track));
  else baseTrack = [...new Set(selected.map((c) => c.track))].sort()[0];

  const selectedSet = new Set(ids);
  const items = [];
  for (let i = 0; i < state.clips.length; i += 1) {
    const clip = state.clips[i];
    if (!selectedSet.has(clip.id)) continue;
    items.push({
      clipId: clip.id,
      originalIndex: i,
      offset: clip.start - minStart,
      duration: clip.end - clip.start,
      trackOffset: trackType === 'number' ? clip.track - baseTrack : 0,
      track: clip.track,
      clip: cloneValue(clip),
    });
  }

  const gen = nextCompoundId(state);
  const id = gen.id;
  const rawName = options && typeof options.name === 'string' ? options.name.trim() : '';
  const name = rawName || `Compound ${gen.nextId - 1}`;
  const compound = {
    id,
    name,
    sequenceId,
    start: minStart,
    end: maxEnd,
    baseTrack,
    depth,
    items,
  };
  const clip = {
    id,
    kind: 'compound',
    compoundId: id,
    name,
    sequenceId,
    track: baseTrack,
    start: minStart,
    end: maxEnd,
    depth,
  };

  const clips = [];
  let inserted = false;
  for (const c of state.clips) {
    if (selectedSet.has(c.id)) {
      if (!inserted) { clips.push(clip); inserted = true; }
    } else {
      clips.push(c);
    }
  }

  const nextState = {
    ...state,
    clips,
    compounds: { ...compounds, [id]: compound },
    editStack: [...(state.editStack || [])],
    nextId: gen.nextId,
  };
  return { ok: true, state: nextState, compoundId: id, compound, clip, selectedIds: ids, depth };
}

export function wrapSelection(state, selection, options = {}) {
  return buildWrapPlan(state, selection, options);
}

export function previewWrap(state, selection, options = {}) {
  const plan = buildWrapPlan(state, selection, options);
  if (!plan.ok) return plan;
  return {
    ok: true,
    preview: {
      baseState: state,
      selection: plan.selectedIds,
      compoundId: plan.compoundId,
      compound: plan.compound,
      clip: plan.clip,
      nextState: plan.state,
      depth: plan.depth,
    },
  };
}

const unwrapPreview = (input) => (input && input.preview ? input.preview : input);

export function commitWrap(input) {
  const preview = unwrapPreview(input);
  if (!preview || !preview.baseState || !preview.nextState) {
    return fail(REASON_CODES.INVALID_PREVIEW, 'invalid wrap preview');
  }
  return {
    ok: true,
    state: preview.nextState,
    compoundId: preview.compoundId,
    compound: preview.compound,
    clip: preview.clip,
    changed: preview.nextState !== preview.baseState,
  };
}

export function cancelWrap(input) {
  const preview = unwrapPreview(input);
  if (!preview || !preview.baseState) return fail(REASON_CODES.INVALID_PREVIEW, 'invalid wrap preview');
  return { ok: true, state: preview.baseState, changed: false, cancelled: true };
}

export function unwrapCompound(state, compoundId) {
  if (!state || !Array.isArray(state.clips)) return fail(REASON_CODES.INVALID_SERIALIZATION, 'state is required');
  const idx = state.clips.findIndex((c) => c && c.id === compoundId);
  if (idx < 0) return fail(REASON_CODES.NOT_FOUND, 'compound clip was not found on timeline', { compoundId });
  const clip = state.clips[idx];
  if (clip.kind !== 'compound') return fail(REASON_CODES.NOT_COMPOUND, 'clip is not a compound clip', { compoundId });
  const cid = clip.compoundId ?? clip.id;
  const compounds = state.compounds || {};
  const comp = compounds[cid];
  if (!comp) return fail(REASON_CODES.NOT_FOUND, 'compound data was not found', { compoundId: cid });
  const cycle = detectCycle(compounds);
  if (cycle) return fail(REASON_CODES.CIRCULAR_REFERENCE, 'compound graph contains a cycle', { cycle });

  const nextCompounds = { ...compounds };
  delete nextCompounds[cid];
  const baseStart = clip.start;
  const baseTrack = typeof clip.track === 'number' ? clip.track : comp.baseTrack;
  const restored = [];
  for (const item of comp.items) {
    const rc = cloneValue(item.clip);
    rc.start = baseStart + item.offset;
    rc.end = rc.start + item.duration;
    if (typeof item.track === 'number') rc.track = baseTrack + item.trackOffset;
    else rc.track = item.track;
    restored.push(rc);
    if (rc.kind === 'compound' && typeof rc.compoundId === 'string' && nextCompounds[rc.compoundId]) {
      const inner = nextCompounds[rc.compoundId];
      const nextBase = typeof rc.track === 'number' ? rc.track : inner.baseTrack;
      if (inner.start !== rc.start || inner.end !== rc.end || inner.baseTrack !== nextBase) {
        nextCompounds[rc.compoundId] = { ...inner, start: rc.start, end: rc.end, baseTrack: nextBase };
      }
    }
  }
  const remaining = [...state.clips.slice(0, idx), ...state.clips.slice(idx + 1)];
  const total = remaining.length + restored.length;
  const oldIndices = comp.items.map((it) => it.originalIndex);
  const canMerge = oldIndices.every((v) => Number.isInteger(v) && v >= 0 && v < total)
    && new Set(oldIndices).size === oldIndices.length;
  let clips;
  if (canMerge) {
    clips = [];
    const byOld = new Map(comp.items.map((it, i) => [it.originalIndex, restored[i]]));
    let rem = 0;
    for (let pos = 0; pos < total; pos += 1) {
      if (byOld.has(pos)) clips.push(byOld.get(pos));
      else clips.push(remaining[rem++]);
    }
  } else {
    clips = [...state.clips.slice(0, idx), ...restored, ...state.clips.slice(idx + 1)];
  }
  const editStack = (state.editStack || []).filter((id) => id !== cid);
  const maxNum = Object.keys(nextCompounds).reduce((m, id) => {
    const match = /^cmp-(\d+)$/.exec(id);
    return match ? Math.max(m, Number(match[1])) : m;
  }, 0);
  const nextId = Math.max(1, maxNum + 1);
  return {
    ok: true,
    state: { ...state, clips, compounds: nextCompounds, editStack, nextId },
    compoundId: cid,
    restored,
    removedClip: clip,
  };
}

export function enterCompound(state, compoundId) {
  if (!state || !state.compounds || !state.compounds[compoundId]) {
    return fail(REASON_CODES.NOT_FOUND, 'compound was not found', { compoundId });
  }
  const cycle = detectCycle(state.compounds);
  if (cycle) return fail(REASON_CODES.CIRCULAR_REFERENCE, 'compound graph contains a cycle', { cycle });
  const stack = state.editStack || [];
  if (stack[stack.length - 1] === compoundId) {
    return { ok: true, state, changed: false };
  }
  if (stack.includes(compoundId)) {
    return fail(REASON_CODES.CIRCULAR_REFERENCE, 'compound is already in the edit stack', { cycle: [...stack, compoundId] });
  }
  if (stack.length === 0) {
    const onTimeline = state.clips.some((c) => c.kind === 'compound' && (c.compoundId ?? c.id) === compoundId);
    if (!onTimeline) return fail(REASON_CODES.NOT_ON_TIMELINE, 'compound is not on the timeline', { compoundId });
  } else {
    const parent = state.compounds[stack[stack.length - 1]];
    const isChild = parent.items.some((it) => it.clip?.kind === 'compound' && (it.clip.compoundId ?? it.clip.id) === compoundId);
    if (!isChild) return fail(REASON_CODES.NOT_CHILD_COMPOUND, 'compound is not a child of the active compound', { compoundId });
  }
  return {
    ok: true,
    state: { ...state, editStack: [...stack, compoundId] },
    changed: true,
  };
}

export function exitCompound(state) {
  const stack = Array.isArray(state?.editStack) ? state.editStack : [];
  if (stack.length === 0) return { ok: true, state, changed: false };
  return {
    ok: true,
    state: { ...state, editStack: stack.slice(0, -1) },
    changed: true,
  };
}

export function getEditPath(state) {
  const stack = Array.isArray(state?.editStack) ? state.editStack : [];
  const compounds = state?.compounds || {};
  const maxDepth = state?.maxDepth ?? 0;
  const path = stack.map((id, i) => {
    const comp = compounds[id];
    const name = comp?.name ?? id;
    const depth = i + 1;
    return { id, name, depth, depthLimit: maxDepth, label: `${depth}/${maxDepth} ${name}` };
  });
  return {
    ok: true,
    depth: stack.length,
    maxDepth,
    atRoot: stack.length === 0,
    depthLabel: `${stack.length}/${maxDepth}`,
    breadcrumb: ['Timeline', ...path.map((p) => p.name)].join(' / '),
    path,
  };
}

export function serializeState(state) {
  return JSON.stringify(state);
}

export function deserializeState(input) {
  let raw;
  try {
    raw = typeof input === 'string' ? JSON.parse(input) : cloneValue(input);
  } catch (err) {
    return fail(REASON_CODES.INVALID_SERIALIZATION, 'failed to parse serialized state', { cause: String(err?.message ?? err) });
  }
  const check = validateState(raw);
  if (!check.ok) return check;
  const state = {
    version: VERSION,
    clips: raw.clips,
    compounds: raw.compounds,
    editStack: raw.editStack,
    maxDepth: raw.maxDepth,
    nextId: raw.nextId,
    bounds: raw.bounds ?? null,
  };
  return { ok: true, state };
}
