// Pure (DOM-free) planner: batch-adjust duration of selected timeline clips.
// Modes: target (same length) / ratio (scale). Keeps or repacks gaps, detects overlaps.
export const OPERATION = 'timeline.batchTrim';
export const RECIPE_SCHEMA = 'monta.timeline.batchTrim/v1';

const EPS = 1e-9;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const round = (v) => Math.round(v * 1e6) / 1e6;

export function validateRequest(req) {
  const errors = [];
  if (!req || typeof req !== 'object') return ['request must be an object'];
  const clips = req.clips;
  if (!Array.isArray(clips) || clips.length === 0) errors.push('clips must be a non-empty array');
  const ids = new Set();
  (Array.isArray(clips) ? clips : []).forEach((c, i) => {
    if (!c || typeof c !== 'object') { errors.push(`clips[${i}] must be an object`); return; }
    if (typeof c.id !== 'string' || !c.id) errors.push(`clips[${i}].id must be a non-empty string`);
    else if (ids.has(c.id)) errors.push(`duplicate clip id: ${c.id}`);
    else ids.add(c.id);
    if (!isNum(c.start) || c.start < 0) errors.push(`clips[${i}].start must be >= 0`);
    if (!isNum(c.duration) || c.duration <= 0) errors.push(`clips[${i}].duration must be > 0`);
    if (c.sourceDuration !== undefined && (!isNum(c.sourceDuration) || c.sourceDuration <= 0)) {
      errors.push(`clips[${i}].sourceDuration must be > 0`);
    }
  });
  if (!Array.isArray(req.selectedIds) || req.selectedIds.length === 0) {
    errors.push('selectedIds must be a non-empty array');
  } else {
    const seen = new Set();
    for (const id of req.selectedIds) {
      if (typeof id !== 'string' || !id) errors.push('selectedIds entries must be non-empty strings');
      else if (!ids.has(id)) errors.push(`unknown selected clip: ${id}`);
      else if (seen.has(id)) errors.push(`duplicate selected clip: ${id}`);
      seen.add(id);
    }
  }
  if (req.mode !== 'target' && req.mode !== 'ratio') errors.push("mode must be 'target' or 'ratio'");
  else if (req.mode === 'target' && (!isNum(req.targetDuration) || req.targetDuration <= 0)) {
    errors.push('targetDuration must be > 0');
  } else if (req.mode === 'ratio' && (!isNum(req.ratio) || req.ratio <= 0)) {
    errors.push('ratio must be > 0');
  }
  if (req.keepGaps !== undefined && typeof req.keepGaps !== 'boolean') errors.push('keepGaps must be boolean');
  if (req.gap !== undefined && (!isNum(req.gap) || req.gap < 0)) errors.push('gap must be >= 0');
  if (req.insufficient !== undefined && req.insufficient !== 'block' && req.insufficient !== 'warn') {
    errors.push("insufficient must be 'block' or 'warn'");
  }
  return errors;
}

export function planBatchTrim(req) {
  const errors = validateRequest(req);
  if (errors.length) {
    return { ok: false, status: 'invalid', operation: OPERATION, errors, issues: [], changes: [], moves: [], overlaps: [] };
  }
  const keepGaps = req.keepGaps !== false;
  const insufficient = req.insufficient || 'warn';
  const gap = req.gap ?? 0;
  const clips = req.clips
    .map((c) => ({ id: c.id, start: c.start, duration: c.duration, sourceDuration: c.sourceDuration ?? c.duration }))
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const selected = new Set(req.selectedIds);
  const issues = [];
  const desired = new Map();
  for (const c of clips) {
    if (!selected.has(c.id)) continue;
    const want = req.mode === 'target' ? req.targetDuration : c.duration * req.ratio;
    if (want > c.sourceDuration + EPS) {
      const blocking = insufficient === 'block';
      issues.push({
        code: 'INSUFFICIENT_SOURCE', clipId: c.id,
        requested: round(want), available: round(c.sourceDuration),
        severity: blocking ? 'blocking' : 'warning',
      });
      desired.set(c.id, blocking ? want : c.sourceDuration);
    } else {
      desired.set(c.id, want);
    }
  }
  const changes = [];
  const moves = [];
  const layout = [];
  if (keepGaps) {
    let shift = 0;
    for (const c of clips) {
      const start = round(c.start + shift);
      if (selected.has(c.id)) {
        const duration = round(desired.get(c.id));
        changes.push({ id: c.id, oldStart: c.start, oldDuration: c.duration, start, duration, delta: round(duration - c.duration) });
        shift += duration - c.duration;
      } else {
        if (Math.abs(shift) > EPS) moves.push({ id: c.id, oldStart: c.start, start, delta: round(shift) });
      }
      layout.push({ id: c.id, start, duration: selected.has(c.id) ? round(desired.get(c.id)) : c.duration });
    }
  } else {
    const picked = clips.filter((c) => selected.has(c.id));
    const anchor = picked[0].start;
    const oldEnd = Math.max(...picked.map((c) => c.start + c.duration));
    let cursor = anchor;
    for (const c of picked) {
      const duration = round(desired.get(c.id));
      changes.push({ id: c.id, oldStart: c.start, oldDuration: c.duration, start: round(cursor), duration, delta: round(duration - c.duration) });
      layout.push({ id: c.id, start: round(cursor), duration });
      cursor += duration + gap;
    }
    const newEnd = cursor - gap;
    const shift = round(newEnd - oldEnd);
    for (const c of clips) {
      if (selected.has(c.id)) continue;
      const start = c.start >= oldEnd - EPS ? round(c.start + shift) : c.start;
      if (start !== c.start) moves.push({ id: c.id, oldStart: c.start, start, delta: round(start - c.start) });
      layout.push({ id: c.id, start, duration: c.duration });
    }
  }
  const overlaps = [];
  const sorted = [...layout].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i], b = sorted[j];
      if (b.start >= a.start + a.duration - EPS) break;
      overlaps.push({ a: a.id, b: b.id, overlap: round(Math.min(a.start + a.duration, b.start + b.duration) - b.start) });
    }
  }
  const blocked = issues.some((i) => i.severity === 'blocking');
  const status = blocked ? 'blocked' : issues.length ? 'warning' : 'ok';
  return { ok: !blocked, status, operation: OPERATION, issues, changes, moves, overlaps };
}

export function serializePlan(plan) {
  return JSON.stringify(plan);
}

export function deserializePlan(json) {
  const plan = typeof json === 'string' ? JSON.parse(json) : json;
  const ok = plan && typeof plan === 'object' && plan.operation === OPERATION &&
    Array.isArray(plan.changes) && Array.isArray(plan.moves) && Array.isArray(plan.overlaps) && Array.isArray(plan.issues);
  if (!ok) throw new Error('Invalid plan payload');
  return plan;
}

export function toRecipe(req) {
  const errors = validateRequest(req);
  if (errors.length) throw new Error(`Invalid request: ${errors.join('; ')}`);
  return { schema: RECIPE_SCHEMA, operation: OPERATION, params: structuredClone(req) };
}

export function fromRecipe(recipe) {
  if (!recipe || recipe.schema !== RECIPE_SCHEMA || recipe.operation !== OPERATION) {
    throw new Error('Unsupported recipe');
  }
  return structuredClone(recipe.params);
}
