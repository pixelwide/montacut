// Pure, DOM-free clip color-label operations (MontaCut integration-ready).

export const DEFAULT_PALETTE = Object.freeze([
  { id: 'red', name: '빨강', color: '#ef4444' },
  { id: 'orange', name: '주황', color: '#f97316' },
  { id: 'yellow', name: '노랑', color: '#eab308' },
  { id: 'green', name: '초록', color: '#22c55e' },
  { id: 'blue', name: '파랑', color: '#3b82f6' },
  { id: 'purple', name: '보라', color: '#a855f7' },
  { id: 'gray', name: '회색', color: '#6b7280' },
]);

const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function isValidColor(color) {
  return typeof color === 'string' && HEX_RE.test(color.trim());
}

export function normalizeColor(color) {
  if (!isValidColor(color)) throw new Error(`invalid color: ${String(color)}`);
  const hex = color.trim().toLowerCase();
  if (hex.length === 4) {
    return '#' + [...hex.slice(1)].map((c) => c + c).join('');
  }
  return hex;
}

function assertLabel(state, labelId) {
  if (!Object.prototype.hasOwnProperty.call(state.labels, labelId)) {
    throw new Error(`unknown label: ${String(labelId)}`);
  }
}

function normalizeClipIds(clipIds) {
  if (clipIds == null) return [];
  if (!Array.isArray(clipIds)) throw new TypeError('clipIds must be an array');
  return [...new Set(clipIds.filter((id) => typeof id === 'string' && id.length > 0))];
}

function buildLabels(list) {
  if (!Array.isArray(list)) throw new Error('labels must be an array');
  const labels = {};
  for (const item of list) {
    if (!item || typeof item.id !== 'string' || !item.id) throw new Error('label id required');
    if (typeof item.name !== 'string' || !item.name.trim()) throw new Error('label name required');
    if (labels[item.id]) throw new Error(`duplicate label id: ${item.id}`);
    labels[item.id] = { id: item.id, name: item.name.trim(), color: normalizeColor(item.color) };
  }
  return labels;
}

export function createState({ labels = DEFAULT_PALETTE, assignments = {}, sources = {} } = {}) {
  const labelMap = buildLabels(labels);
  const cleanAssignments = {};
  for (const [clipId, labelId] of Object.entries(assignments || {})) {
    if (!Object.prototype.hasOwnProperty.call(labelMap, labelId)) {
      throw new Error(`unknown label in assignments: ${String(labelId)}`);
    }
    cleanAssignments[clipId] = labelId;
  }
  const cleanSources = {};
  for (const [clipId, sourceId] of Object.entries(sources || {})) {
    if (typeof sourceId === 'string' && sourceId) cleanSources[clipId] = sourceId;
  }
  return { labels: labelMap, assignments: cleanAssignments, sources: cleanSources };
}

export function createLabel(state, { id, name, color }) {
  const labelId = id || `custom-${Object.keys(state.labels).length + 1}`;
  if (state.labels[labelId]) throw new Error(`duplicate label id: ${labelId}`);
  const label = { id: labelId, name: String(name || '').trim(), color: normalizeColor(color) };
  if (!label.name) throw new Error('label name required');
  return {
    state: { ...state, labels: { ...state.labels, [labelId]: label } },
    label,
  };
}

export function renameLabel(state, labelId, newName) {
  assertLabel(state, labelId);
  const name = String(newName || '').trim();
  if (!name) throw new Error('label name required');
  const labels = { ...state.labels, [labelId]: { ...state.labels[labelId], name } };
  return { ...state, labels };
}

export function removeLabel(state, labelId) {
  assertLabel(state, labelId);
  const labels = { ...state.labels };
  delete labels[labelId];
  const assignments = {};
  for (const [clipId, assigned] of Object.entries(state.assignments)) {
    if (assigned !== labelId) assignments[clipId] = assigned;
  }
  return { ...state, labels, assignments };
}

function applyInternal(state, clipIds, labelId, options = {}) {
  const ids = normalizeClipIds(clipIds);
  if (labelId !== null) assertLabel(state, labelId);
  if (!ids.length) return { state, undo: { op: labelId === null ? 'clear' : 'apply', changes: [] } };
  const sources = { ...state.sources, ...(options.sources || {}) };
  const targets = new Set();
  if (options.propagate) {
    const sourceIds = new Set();
    for (const id of ids) {
      if (sources[id]) sourceIds.add(sources[id]);
    }
    for (const [clipId, sourceId] of Object.entries(sources)) {
      if (sourceIds.has(sourceId)) targets.add(clipId);
    }
    for (const id of ids) {
      if (!sources[id]) targets.add(id);
    }
  } else {
    for (const id of ids) targets.add(id);
  }
  const assignments = { ...state.assignments };
  const changes = [];
  for (const clipId of targets) {
    const before = assignments[clipId] ?? null;
    if (before === labelId) continue;
    if (labelId === null) delete assignments[clipId];
    else assignments[clipId] = labelId;
    changes.push({ clipId, before, after: labelId });
  }
  if (!changes.length) return { state, undo: { op: labelId === null ? 'clear' : 'apply', changes: [] } };
  return {
    state: { ...state, assignments },
    undo: { op: labelId === null ? 'clear' : 'apply', changes },
  };
}

export function applyLabel(state, clipIds, labelId, options = {}) {
  if (labelId === null || labelId === undefined) throw new Error('labelId required');
  return applyInternal(state, clipIds, labelId, options);
}

export function clearLabel(state, clipIds, options = {}) {
  return applyInternal(state, clipIds, null, options);
}

export function undo(state, undoInfo) {
  if (!undoInfo || !Array.isArray(undoInfo.changes)) throw new TypeError('invalid undo info');
  if (!undoInfo.changes.length) return state;
  const assignments = { ...state.assignments };
  let changed = false;
  for (const { clipId, before, after } of undoInfo.changes) {
    const current = assignments[clipId] ?? null;
    if (current !== after) continue; // keep newer edits
    if (before === null) delete assignments[clipId];
    else assignments[clipId] = before;
    changed = true;
  }
  return changed ? { ...state, assignments } : state;
}

export function countByLabel(state, clipIds) {
  const counts = {};
  for (const id of Object.keys(state.labels)) counts[id] = 0;
  if (Array.isArray(clipIds)) {
    const ids = normalizeClipIds(clipIds);
    let labeled = 0;
    for (const clipId of ids) {
      const labelId = state.assignments[clipId];
      if (labelId && counts[labelId] !== undefined) {
        counts[labelId] += 1;
        labeled += 1;
      }
    }
    return { counts, labeled, unlabeled: ids.length - labeled, total: ids.length };
  }
  const entries = Object.entries(state.assignments);
  let labeled = 0;
  for (const [, labelId] of entries) {
    if (counts[labelId] !== undefined) {
      counts[labelId] += 1;
      labeled += 1;
    }
  }
  return { counts, labeled, unlabeled: 0, total: labeled };
}

function resolveCriteria(state, criteria = {}) {
  const mode = criteria.mode || 'include';
  if (!['include', 'exclude', 'unlabeled'].includes(mode)) throw new Error(`unknown mode: ${mode}`);
  const raw = criteria.labelIds == null ? [] : Array.isArray(criteria.labelIds) ? criteria.labelIds : [criteria.labelIds];
  for (const id of raw) assertLabel(state, id);
  return { mode, want: raw.length ? new Set(raw) : null };
}

export function filterClips(state, clipIds, criteria = {}) {
  const { mode, want } = resolveCriteria(state, criteria);
  return normalizeClipIds(clipIds).filter((clipId) => {
    const labelId = state.assignments[clipId] ?? null;
    if (mode === 'unlabeled') return labelId === null;
    if (want === null) return mode === 'exclude' ? labelId === null : labelId !== null;
    if (mode === 'exclude') return labelId === null || !want.has(labelId);
    return labelId !== null && want.has(labelId);
  });
}

export function getClipLabel(state, clipId) {
  const labelId = state.assignments[clipId];
  return labelId && state.labels[labelId] ? state.labels[labelId] : null;
}

export function isHighlighted(state, clipId, criteria = {}) {
  return filterClips(state, [clipId], criteria).length === 1;
}

export function serializeState(state) {
  return JSON.stringify({
    version: 1,
    labels: Object.values(state.labels),
    assignments: state.assignments,
    sources: state.sources,
  });
}

export function deserializeState(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      throw new Error('invalid state json');
    }
  }
  if (!data || data.version !== 1 || !Array.isArray(data.labels)) throw new Error('invalid state');
  return createState({ labels: data.labels, assignments: data.assignments, sources: data.sources });
}

export function resetState(state, { keepLabels = true } = {}) {
  return createState({
    labels: keepLabels ? Object.values(state.labels) : DEFAULT_PALETTE,
    assignments: {},
    sources: {},
  });
}
