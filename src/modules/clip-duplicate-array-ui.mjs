// clip-duplicate-array-ui.mjs
// Pure module: plans duplicate-array placement of a selected clip.
// No DOM / no UI imports; usable from API, recipe, or UI layers.

export const VERSION = 1;
export const MAX_COUNT = 50;
export const DIRECTIONS = Object.freeze(['after', 'before', 'parallel']);
export const OVERLAP_POLICIES = Object.freeze(['shift', 'reject']);
export const PROPERTY_POLICIES = Object.freeze(['inherit', 'reset']);
export const RESET_DEFAULTS = Object.freeze({ name: '', color: null, opacity: 1, locked: false });

const isStr = (v) => typeof v === 'string' && v.trim() !== '';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const err = (code, field, message) => ({ code, field, message });
const overlaps = (aS, aD, bS, bD) => aS < bS + bD && bS < aS + aD;

export function validateClip(clip) {
  const errors = [];
  if (!clip || typeof clip !== 'object' || Array.isArray(clip)) {
    return { ok: false, errors: [err('EMPTY_SELECTION', 'clip', 'a single clip is required')] };
  }
  if (!isStr(clip.id)) errors.push(err('INVALID_CLIP', 'id', 'clip.id must be a non-empty string'));
  if (!isStr(clip.trackId)) errors.push(err('INVALID_CLIP', 'trackId', 'clip.trackId must be a non-empty string'));
  if (!isNum(clip.start) || clip.start < 0) errors.push(err('INVALID_CLIP', 'start', 'clip.start must be a finite number >= 0'));
  if (!isNum(clip.duration) || clip.duration <= 0) errors.push(err('INVALID_CLIP', 'duration', 'clip.duration must be a finite number > 0'));
  return { ok: errors.length === 0, errors };
}

export function validateDuplicateOptions(options = {}, clip = null) {
  const errors = [];
  const opts = options && typeof options === 'object' && !Array.isArray(options) ? options : {};
  const count = opts.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > MAX_COUNT) {
    errors.push(err('INVALID_COUNT', 'count', `count must be an integer 1..${MAX_COUNT}`));
  }
  const interval = opts.interval ?? 0;
  if (!isNum(interval) || interval < 0) {
    errors.push(err('INVALID_INTERVAL', 'interval', 'interval must be a finite number >= 0'));
  }
  const direction = opts.direction ?? 'after';
  if (!DIRECTIONS.includes(direction)) {
    errors.push(err('INVALID_DIRECTION', 'direction', `direction must be one of ${DIRECTIONS.join(', ')}`));
  }
  const overlapPolicy = opts.overlapPolicy ?? 'shift';
  if (!OVERLAP_POLICIES.includes(overlapPolicy)) {
    errors.push(err('INVALID_OVERLAP_POLICY', 'overlapPolicy', `overlapPolicy must be one of ${OVERLAP_POLICIES.join(', ')}`));
  }
  const propertyPolicy = opts.propertyPolicy ?? 'inherit';
  if (!PROPERTY_POLICIES.includes(propertyPolicy)) {
    errors.push(err('INVALID_PROPERTY_POLICY', 'propertyPolicy', `propertyPolicy must be one of ${PROPERTY_POLICIES.join(', ')}`));
  }
  const resetFields = opts.resetFields ?? Object.keys(RESET_DEFAULTS);
  if (!Array.isArray(resetFields) || resetFields.some((f) => !isStr(f))) {
    errors.push(err('INVALID_RESET_FIELDS', 'resetFields', 'resetFields must be an array of non-empty strings'));
  }
  const targetTrackId = opts.targetTrackId ?? null;
  if (direction === 'parallel') {
    if (!isStr(targetTrackId)) {
      errors.push(err('MISSING_TARGET_TRACK', 'targetTrackId', 'parallel direction requires targetTrackId'));
    } else if (clip && targetTrackId === clip.trackId) {
      errors.push(err('TARGET_TRACK_SAME', 'targetTrackId', 'parallel targetTrackId must differ from source trackId'));
    }
  } else if (targetTrackId !== null && clip && targetTrackId !== clip.trackId) {
    errors.push(err('INVALID_TARGET_TRACK', 'targetTrackId', `targetTrackId must be omitted or equal source trackId for ${direction}`));
  }
  if (errors.length) return { ok: false, errors, value: null };
  return {
    ok: true,
    errors: [],
    value: {
      count,
      interval,
      direction,
      targetTrackId: direction === 'parallel' ? targetTrackId : (clip ? clip.trackId : targetTrackId),
      overlapPolicy,
      propertyPolicy,
      resetFields: [...resetFields],
    },
  };
}

function normalizeSelection(selection) {
  if (Array.isArray(selection)) {
    if (selection.length === 0) return { errors: [err('EMPTY_SELECTION', 'selection', 'no clip selected')] };
    if (selection.length > 1) return { errors: [err('MULTI_SELECTION_UNSUPPORTED', 'selection', 'expected exactly one selected clip')] };
    return { clip: selection[0] };
  }
  return { clip: selection };
}

function findFreeStart(occupied, start, duration) {
  let s = start;
  for (const c of occupied) {
    if (overlaps(s, duration, c.start, c.duration)) s = c.start + c.duration;
  }
  return s;
}

function buildCopy(clip, opts, { id, trackId, start }) {
  const extras = {};
  for (const [k, v] of Object.entries(clip)) {
    if (k === 'id' || k === 'trackId' || k === 'start' || k === 'duration') continue;
    extras[k] = v;
  }
  if (opts.propertyPolicy === 'reset') {
    for (const f of opts.resetFields) {
      if (Object.prototype.hasOwnProperty.call(RESET_DEFAULTS, f)) extras[f] = RESET_DEFAULTS[f];
      else delete extras[f];
    }
  }
  return { ...extras, id, sourceId: clip.id, trackId, start, duration: clip.duration };
}

export function planDuplicateArray(selection, options = {}, context = {}) {
  const sel = normalizeSelection(selection);
  if (sel.errors) return { ok: false, errors: sel.errors };
  const clip = sel.clip;
  const clipCheck = validateClip(clip);
  if (!clipCheck.ok) return { ok: false, errors: clipCheck.errors };
  const optCheck = validateDuplicateOptions(options, clip);
  if (!optCheck.ok) return { ok: false, errors: optCheck.errors };
  const opts = optCheck.value;

  const existing = Array.isArray(context?.clips)
    ? context.clips.filter((c) => c && typeof c === 'object' && isStr(c.trackId) && isNum(c.start) && isNum(c.duration))
    : [];
  const usedIds = new Set(existing.map((c) => c.id).filter(isStr));
  usedIds.add(clip.id);

  const targetTrackId = opts.targetTrackId;
  const occupied = existing
    .filter((c) => c.trackId === targetTrackId)
    .map((c) => ({ start: c.start, duration: c.duration }));
  if (clip.trackId === targetTrackId) occupied.push({ start: clip.start, duration: clip.duration });

  const step = clip.duration + opts.interval;
  const raw = [];
  for (let k = 1; k <= opts.count; k += 1) {
    const offset = opts.direction === 'before' ? -k * step : k * step;
    raw.push(Math.max(0, clip.start + offset));
  }
  raw.sort((a, b) => a - b);

  let idNum = 1;
  const nextId = () => {
    let id;
    do {
      id = `${clip.id}__dup${idNum}`;
      idNum += 1;
    } while (usedIds.has(id));
    usedIds.add(id);
    return id;
  };

  const copies = [];
  const rejected = [];
  raw.forEach((candidate, i) => {
    let start = candidate;
    if (opts.overlapPolicy === 'reject') {
      if (occupied.some((c) => overlaps(start, clip.duration, c.start, c.duration))) {
        rejected.push({ index: i + 1, trackId: targetTrackId, start, reason: 'overlap' });
        return;
      }
    } else {
      start = findFreeStart([...occupied].sort((a, b) => a.start - b.start), start, clip.duration);
    }
    copies.push(buildCopy(clip, opts, { id: nextId(), trackId: targetTrackId, start }));
    occupied.push({ start, duration: clip.duration });
  });

  const plan = {
    version: VERSION,
    sourceId: clip.id,
    sourceTrackId: clip.trackId,
    options: opts,
    copies,
    rejected,
    undo: { type: 'delete-clips', clipIds: copies.map((c) => c.id), restoreSelectionId: clip.id },
  };
  return { ok: true, plan };
}

export function validatePlan(plan) {
  const errors = [];
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    return [err('INVALID_PLAN', 'plan', 'plan must be an object')];
  }
  if (plan.version !== VERSION) errors.push(err('UNSUPPORTED_VERSION', 'version', `expected version ${VERSION}`));
  if (!isStr(plan.sourceId)) errors.push(err('INVALID_PLAN', 'sourceId', 'sourceId must be a non-empty string'));
  if (!Array.isArray(plan.copies)) {
    errors.push(err('INVALID_PLAN', 'copies', 'copies must be an array'));
  } else {
    plan.copies.forEach((c, i) => {
      if (!c || typeof c !== 'object' || !isStr(c.id) || !isStr(c.trackId) || !isNum(c.start) || c.start < 0 || !isNum(c.duration) || c.duration <= 0) {
        errors.push(err('INVALID_PLAN', `copies[${i}]`, 'copy must have id, trackId, start >= 0, duration > 0'));
      }
    });
  }
  if (!plan.options || typeof plan.options !== 'object') errors.push(err('INVALID_PLAN', 'options', 'options must be an object'));
  if (!plan.undo || plan.undo.type !== 'delete-clips' || !Array.isArray(plan.undo.clipIds)) {
    errors.push(err('INVALID_PLAN', 'undo', 'undo must be delete-clips with clipIds array'));
  }
  return errors;
}

export function serializePlan(plan) {
  const errors = validatePlan(plan);
  if (errors.length) throw new TypeError(`invalid plan: ${errors.map((e) => e.code).join(', ')}`);
  return JSON.stringify(plan);
}

export function deserializePlan(text) {
  if (typeof text !== 'string') {
    return { ok: false, errors: [err('INVALID_SERIALIZED', 'input', 'expected a JSON string')] };
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, errors: [err('INVALID_JSON', 'input', 'input is not valid JSON')] };
  }
  const errors = validatePlan(data);
  if (errors.length) return { ok: false, errors };
  return { ok: true, plan: data };
}
