// Pure, DOM-free media pool unused-cleanup selection logic (UI, AI API, or recipe).

export const STATE_VERSION = 1;

export const CLEANUP_COMMANDS = Object.freeze({
  selectAll: Object.freeze({ op: 'selectAll', params: [] }),
  deselectAll: Object.freeze({ op: 'deselectAll', params: [] }),
  select: Object.freeze({ op: 'select', params: ['mediaId'] }),
  deselect: Object.freeze({ op: 'deselect', params: ['mediaId'] }),
  toggle: Object.freeze({ op: 'toggle', params: ['mediaId'] }),
});

function fail(message) {
  throw new TypeError(message);
}

function assertObject(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be an object`);
}

function assertId(value, label) {
  if (typeof value !== 'string' || value.trim() === '') fail(`${label} must be a non-empty string`);
  return value;
}

function normalizeMedia(media) {
  if (!Array.isArray(media)) fail('media must be an array');
  const ids = [];
  const seen = new Set();
  for (let i = 0; i < media.length; i += 1) {
    assertObject(media[i], `media[${i}]`);
    const id = assertId(media[i].id, `media[${i}].id`);
    if (seen.has(id)) fail(`duplicate media id: ${id}`);
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function collectReferences(mediaIds, refs, label) {
  if (!Array.isArray(refs)) fail(`${label} must be an array`);
  const known = new Set(mediaIds);
  const out = [];
  for (let i = 0; i < refs.length; i += 1) {
    assertObject(refs[i], `${label}[${i}]`);
    const id = assertId(refs[i].mediaId, `${label}[${i}].mediaId`);
    if (!known.has(id)) fail(`unknown media reference in ${label}: ${id}`);
    out.push(id);
  }
  return out;
}

function normalizeInput(input) {
  assertObject(input, 'input');
  const mediaIds = normalizeMedia(input.media);
  const references = [];
  for (const key of ['timelineClips', 'subtitleClips', 'audioClips']) {
    references.push(...collectReferences(mediaIds, input[key] === undefined ? [] : input[key], key));
  }
  return { mediaIds, references };
}

function analyze(input) {
  const { mediaIds, references } = normalizeInput(input);
  const counts = Object.fromEntries(mediaIds.map((id) => [id, 0]));
  for (const id of references) counts[id] += 1;
  const candidates = mediaIds.filter((id) => counts[id] === 0);
  return { mediaIds, counts, candidates };
}

export function countMediaReferences(input) {
  return analyze(input).counts;
}

export function createCleanupState(input) {
  const { mediaIds, counts, candidates } = analyze(input);
  return { version: STATE_VERSION, mediaIds, counts, candidates, selected: [] };
}

function validateState(state) {
  assertObject(state, 'state');
  if (state.version !== STATE_VERSION) fail('unsupported state version');
  if (!Array.isArray(state.mediaIds) || !Array.isArray(state.candidates) || !Array.isArray(state.selected)) {
    fail('state arrays are required');
  }
  assertObject(state.counts, 'state.counts');
  const ids = new Set();
  for (const id of state.mediaIds) {
    assertId(id, 'state.mediaIds[]');
    if (ids.has(id)) fail(`duplicate state media id: ${id}`);
    ids.add(id);
    if (!Number.isInteger(state.counts[id]) || state.counts[id] < 0) fail(`invalid reference count for ${id}`);
  }
  if (Object.keys(state.counts).length !== ids.size) fail('state.counts does not match state.mediaIds');
  const expected = state.mediaIds.filter((id) => state.counts[id] === 0);
  if (state.candidates.length !== expected.length || state.candidates.some((id, i) => id !== expected[i])) {
    fail('state.candidates is inconsistent');
  }
  const candidateSet = new Set(expected);
  const selectedSet = new Set();
  for (const id of state.selected) {
    if (!candidateSet.has(id)) fail(`selected media is not an unused candidate: ${id}`);
    if (selectedSet.has(id)) fail(`duplicate selected media: ${id}`);
    selectedSet.add(id);
  }
  return state;
}

export function selectAllUnused(state) {
  validateState(state);
  return { ...state, selected: [...state.candidates] };
}

export function deselectAllUnused(state) {
  validateState(state);
  return { ...state, selected: [] };
}

export function setCandidateSelected(state, mediaId, selected) {
  validateState(state);
  assertId(mediaId, 'mediaId');
  if (!state.candidates.includes(mediaId)) fail(`media is not an unused candidate: ${mediaId}`);
  if (typeof selected !== 'boolean') fail('selected must be a boolean');
  const next = new Set(state.selected);
  if (selected) next.add(mediaId);
  else next.delete(mediaId);
  return { ...state, selected: state.candidates.filter((id) => next.has(id)) };
}

export function applyCleanupCommand(state, command) {
  validateState(state);
  assertObject(command, 'command');
  switch (command.op) {
    case 'selectAll':
      return selectAllUnused(state);
    case 'deselectAll':
      return deselectAllUnused(state);
    case 'select':
    case 'deselect':
    case 'toggle': {
      const id = assertId(command.mediaId, 'command.mediaId');
      if (command.op === 'select') return setCandidateSelected(state, id, true);
      if (command.op === 'deselect') return setCandidateSelected(state, id, false);
      return setCandidateSelected(state, id, !state.selected.includes(id));
    }
    default:
      return fail(`unsupported cleanup command: ${String(command.op)}`);
  }
}

export function runCleanupRecipe(input, commands) {
  if (!Array.isArray(commands)) fail('commands must be an array');
  return commands.reduce((state, command) => applyCleanupCommand(state, command), createCleanupState(input));
}

export function serializeCleanupState(state) {
  validateState(state);
  return JSON.stringify(state);
}

export function deserializeCleanupState(serialized) {
  if (typeof serialized !== 'string') fail('serialized state must be a string');
  let parsed;
  try { parsed = JSON.parse(serialized); } catch { fail('serialized state must be valid JSON'); }
  validateState(parsed);
  return {
    version: parsed.version,
    mediaIds: [...parsed.mediaIds],
    counts: { ...parsed.counts },
    candidates: [...parsed.candidates],
    selected: [...parsed.selected],
  };
}
