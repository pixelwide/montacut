// Pure, DOM-free bulk edit state for track names and colors.
// Tracks are plain objects: { id, name, color, ...extras }.

export const STATE_VERSION = 1;
export const DEFAULT_PALETTE = Object.freeze([
  '#e5484d', '#f76b15', '#f5c518', '#30a46c',
  '#0091ff', '#8e4ec6', '#d6409f', '#6e7a86',
]);

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const isInt = Number.isInteger;

function fail(message) {
  throw new Error(message);
}

function isColor(value) {
  return typeof value === 'string' && HEX.test(value);
}

function normalizeTrack(track) {
  if (!track || typeof track !== 'object' || typeof track.id !== 'string' || !track.id) {
    fail('track.id must be a non-empty string');
  }
  return {
    ...track,
    id: track.id,
    name: typeof track.name === 'string' ? track.name : '',
    color: typeof track.color === 'string' ? track.color : null,
  };
}

function normalizeTracks(tracks) {
  if (!Array.isArray(tracks)) fail('tracks must be an array');
  const out = tracks.map(normalizeTrack);
  const ids = new Set();
  for (const t of out) {
    if (ids.has(t.id)) fail(`duplicate track id: ${t.id}`);
    ids.add(t.id);
  }
  return out;
}

export function buildName(rule, index, originalName = '') {
  const r = rule || {};
  const { prefix = '', suffix = '', start = 1, digits = 1, numbering = true } = r;
  if (!isInt(start) || start < 0) fail('rule.start must be a non-negative integer');
  if (!isInt(digits) || digits < 1) fail('rule.digits must be an integer >= 1');
  const num = String(start + index).padStart(digits, '0');
  let template = `${prefix}${suffix}`;
  if (numbering && !template.includes('{n}')) template = `${prefix}{n}${suffix}`;
  return template.replaceAll('{name}', originalName).replaceAll('{n}', num).trim();
}

export function validateOperation(operation) {
  if (!operation || typeof operation !== 'object') fail('operation must be an object');
  if (operation.targetIds != null) {
    if (!Array.isArray(operation.targetIds) || operation.targetIds.some((id) => typeof id !== 'string')) {
      fail('targetIds must be an array of strings');
    }
  }
  switch (operation.type) {
    case 'nameRule':
      if (!operation.rule || typeof operation.rule !== 'object') fail('nameRule.rule required');
      buildName(operation.rule, 0, 'probe');
      break;
    case 'palette':
      if (!Array.isArray(operation.palette) || operation.palette.length === 0) fail('palette must be non-empty');
      if (!operation.palette.every(isColor)) fail('palette contains invalid color');
      if (!isInt(operation.startIndex ?? 0) || (operation.startIndex ?? 0) < 0) fail('startIndex must be >= 0');
      break;
    case 'color':
      if (!isColor(operation.color)) fail('color must be #rgb or #rrggbb');
      break;
    case 'restore':
      if (!Array.isArray(operation.entries)) fail('restore.entries must be an array');
      for (const e of operation.entries) {
        if (!e || typeof e.id !== 'string' || typeof e.name !== 'string' || (e.color !== null && !isColor(e.color))) {
          fail('invalid restore entry');
        }
      }
      break;
    default:
      fail(`unknown operation type: ${operation.type}`);
  }
  return operation;
}

function resolveTargets(tracks, targetIds) {
  if (targetIds == null) return { ids: tracks.map((t) => t.id), missingIds: [] };
  const existing = new Set(tracks.map((t) => t.id));
  const wanted = new Set(targetIds);
  const ids = tracks.filter((t) => wanted.has(t.id)).map((t) => t.id);
  const missingIds = targetIds.filter((id) => !existing.has(id));
  return { ids, missingIds };
}

export function previewBulkEdit(tracks, operation) {
  const list = normalizeTracks(tracks);
  validateOperation(operation);
  const { ids, missingIds } = resolveTargets(list, operation.targetIds);
  const byId = new Map(list.map((t) => [t.id, t]));
  const targetSet = new Set(ids);
  const seen = new Set(
    list.filter((t) => !targetSet.has(t.id)).map((t) => t.name.trim()).filter(Boolean),
  );
  const items = ids.map((id, index) => {
    const track = byId.get(id);
    const before = { name: track.name, color: track.color };
    const proposed = { ...before };
    let error = null;
    if (operation.type === 'nameRule') {
      proposed.name = buildName(operation.rule, index, before.name);
      if (!proposed.name) error = 'empty-name';
    } else if (operation.type === 'palette') {
      const start = operation.startIndex ?? 0;
      proposed.color = operation.palette[(start + index) % operation.palette.length];
    } else if (operation.type === 'color') {
      proposed.color = operation.color;
    } else {
      const entry = operation.entries.find((e) => e.id === id);
      if (!entry) error = 'no-restore-entry';
      else {
        proposed.name = entry.name;
        proposed.color = entry.color;
      }
    }
    if (!error && operation.type !== 'restore') {
      const name = proposed.name.trim();
      if (name && seen.has(name)) error = 'duplicate-name';
      else if (name) seen.add(name);
    }
    const after = error ? before : proposed;
    const changed = after.name !== before.name || after.color !== before.color;
    return { id, before, after, proposed, changed, ok: !error, error };
  });
  const summary = {
    changed: items.filter((i) => i.ok && i.changed).length,
    unchanged: items.filter((i) => i.ok && !i.changed).length,
    failed: items.filter((i) => !i.ok).length,
  };
  return { items, summary, missingIds };
}

export function applyBulkEdit(tracks, operation) {
  const list = normalizeTracks(tracks);
  const preview = previewBulkEdit(list, operation);
  const updates = new Map();
  const entries = [];
  for (const item of preview.items) {
    if (!item.ok) continue;
    updates.set(item.id, item.after);
    if (item.changed) entries.push({ id: item.id, name: item.before.name, color: item.before.color });
  }
  const nextTracks = list.map((t) => (updates.has(t.id) ? { ...t, ...updates.get(t.id) } : t));
  return {
    tracks: nextTracks,
    inverse: { type: 'restore', entries },
    report: {
      items: preview.items,
      summary: preview.summary,
      appliedIds: preview.items.filter((i) => i.ok && i.changed).map((i) => i.id),
      failedIds: preview.items.filter((i) => !i.ok).map((i) => i.id),
      missingIds: preview.missingIds,
    },
  };
}

export function findNameIssues(tracks) {
  const list = normalizeTracks(tracks);
  const emptyIds = [];
  const groups = new Map();
  for (const t of list) {
    const name = t.name.trim();
    if (!name) {
      emptyIds.push(t.id);
      continue;
    }
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(t.id);
  }
  const duplicates = [...groups.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([name, ids]) => ({ name, ids }));
  return { emptyIds, duplicates };
}

export function serializeState(state) {
  if (!state || typeof state !== 'object') fail('state must be an object');
  const payload = {
    version: STATE_VERSION,
    tracks: normalizeTracks(state.tracks ?? []),
    operation: state.operation == null ? null : validateOperation(state.operation),
  };
  return JSON.stringify(payload);
}

export function deserializeState(json) {
  let data;
  try {
    data = JSON.parse(json);
  } catch {
    fail('invalid JSON');
  }
  if (!data || typeof data !== 'object') fail('state must be an object');
  if (data.version !== STATE_VERSION) fail(`unsupported version: ${data.version}`);
  return {
    version: STATE_VERSION,
    tracks: normalizeTracks(data.tracks ?? []),
    operation: data.operation == null ? null : validateOperation(data.operation),
  };
}
