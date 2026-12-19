// MontaCut project notes panel rules: pure, DOM-free, serializable.
// Anchors are millisecond ranges [start, end) inside a project timeline.
const TC_RE = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/;
const MAX_MS = ((99 * 60 + 59) * 60 + 59) * 1000 + 999;
const NOTE_KEYS = ['id', 'text', 'start', 'end', 'resolved', 'createdAt'];
const MAX_TEXT = 5000;

export const OPERATIONS = ['add', 'update', 'delete', 'resolve', 'filter', 'serialize', 'deserialize'];

export function parseTimecode(input) {
  if (typeof input === 'number') {
    if (!Number.isInteger(input) || input < 0 || input > MAX_MS) throw new RangeError(`invalid timecode ms: ${input}`);
    return input;
  }
  if (typeof input !== 'string') throw new TypeError('timecode must be a string or ms integer');
  const m = TC_RE.exec(input.trim());
  if (!m) throw new RangeError(`invalid timecode: ${input}`);
  const h = m[1] === undefined ? 0 : Number(m[1]);
  const min = Number(m[2]);
  const sec = Number(m[3]);
  if (min > 59 || sec > 59) throw new RangeError(`invalid timecode: ${input}`);
  const ms = Number((m[4] ?? '0').padEnd(3, '0'));
  const total = ((h * 60 + min) * 60 + sec) * 1000 + ms;
  if (total > MAX_MS) throw new RangeError(`timecode out of range: ${input}`);
  return total;
}

export function formatTimecode(ms) {
  if (!Number.isInteger(ms) || ms < 0 || ms > MAX_MS) throw new RangeError(`invalid ms: ${ms}`);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const h = Math.floor(ms / 3600000);
  const min = Math.floor((ms % 3600000) / 60000);
  const sec = Math.floor((ms % 60000) / 1000);
  const frac = ms % 1000;
  return `${pad(h)}:${pad(min)}:${pad(sec)}.${pad(frac, 3)}`;
}

function assertNotes(notes) {
  if (!Array.isArray(notes)) throw new TypeError('notes must be an array');
}

function assertAnchor(start, end) {
  const s = parseTimecode(start);
  const e = parseTimecode(end);
  if (e <= s) throw new RangeError('end must be greater than start');
  return { start: s, end: e };
}

function normalizeText(text) {
  if (typeof text !== 'string') throw new TypeError('text must be a string');
  const t = text.trim();
  if (!t) throw new RangeError('text must not be empty');
  if (t.length > MAX_TEXT) throw new RangeError(`text exceeds ${MAX_TEXT} chars`);
  return t;
}

export function createNote(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('note must be an object');
  if (typeof input.id !== 'string' || !input.id.trim()) throw new RangeError('id must be a non-empty string');
  const { start, end } = assertAnchor(input.start, input.end);
  if (input.resolved !== undefined && typeof input.resolved !== 'boolean') throw new TypeError('resolved must be boolean');
  if (input.createdAt !== undefined && !Number.isInteger(input.createdAt)) throw new TypeError('createdAt must be integer ms');
  return Object.freeze({
    id: input.id.trim(),
    text: normalizeText(input.text),
    start,
    end,
    resolved: input.resolved ?? false,
    createdAt: input.createdAt ?? Date.now(),
  });
}

export function updateNote(note, patch) {
  assertNote(note);
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new TypeError('patch must be an object');
  for (const key of Object.keys(patch)) {
    if (!['text', 'start', 'end', 'resolved'].includes(key)) throw new RangeError(`unknown patch field: ${key}`);
  }
  const merged = { ...note, ...patch };
  if (patch.start !== undefined || patch.end !== undefined) Object.assign(merged, assertAnchor(merged.start, merged.end));
  if (patch.text !== undefined) merged.text = normalizeText(patch.text);
  if (patch.resolved !== undefined && typeof patch.resolved !== 'boolean') throw new TypeError('resolved must be boolean');
  return createNote(merged);
}

function assertNote(note) {
  const keys = Object.keys(note ?? {}).sort();
  if (keys.join(',') !== [...NOTE_KEYS].sort().join(',')) throw new RangeError('invalid note shape');
  createNote(note);
}

export function deleteNote(notes, id) {
  assertNotes(notes);
  if (!notes.some((n) => n.id === id)) throw new RangeError(`unknown note id: ${id}`);
  return notes.filter((n) => n.id !== id).map((n) => Object.freeze({ ...n }));
}

export function filterNotes(notes, { status = 'all', query = '' } = {}) {
  assertNotes(notes);
  if (!['all', 'resolved', 'unresolved'].includes(status)) throw new RangeError(`invalid status: ${status}`);
  if (typeof query !== 'string') throw new TypeError('query must be a string');
  const q = query.trim().toLowerCase();
  return notes.filter((n) => {
    assertNote(n);
    if (status === 'resolved' && !n.resolved) return false;
    if (status === 'unresolved' && n.resolved) return false;
    return !q || n.text.toLowerCase().includes(q);
  });
}

export function sortNotes(notes) {
  assertNotes(notes);
  return [...notes]
    .map((n) => { assertNote(n); return n; })
    .sort((a, b) => a.start - b.start || a.end - b.end || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

export function serializeNotes(notes) {
  assertNotes(notes);
  notes.forEach(assertNote);
  const ids = new Set();
  for (const n of notes) {
    if (ids.has(n.id)) throw new RangeError(`duplicate note id: ${n.id}`);
    ids.add(n.id);
  }
  return JSON.stringify({ version: 1, notes });
}

export function deserializeNotes(json) {
  if (typeof json !== 'string') throw new TypeError('json must be a string');
  let data;
  try { data = JSON.parse(json); } catch { throw new RangeError('malformed notes JSON'); }
  if (!data || data.version !== 1 || !Array.isArray(data.notes)) throw new RangeError('unsupported notes payload');
  const notes = data.notes.map((n) => createNote(n));
  if (new Set(notes.map((n) => n.id)).size !== notes.length) throw new RangeError('duplicate note id');
  return notes;
}

// Shared operation layer for UI, AI API and recipes.
export function applyOperation(notes, op) {
  assertNotes(notes);
  if (!op || typeof op !== 'object' || typeof op.op !== 'string') throw new TypeError('operation must have op');
  switch (op.op) {
    case 'add': {
      if (notes.some((n) => n.id === op.note?.id)) throw new RangeError(`duplicate note id: ${op.note?.id}`);
      const note = createNote(op.note);
      return { notes: [...notes, note], result: note };
    }
    case 'update': {
      const idx = notes.findIndex((n) => n.id === op.id);
      if (idx < 0) throw new RangeError(`unknown note id: ${op.id}`);
      const note = updateNote(notes[idx], op.patch);
      return { notes: notes.map((n, i) => (i === idx ? note : n)), result: note };
    }
    case 'delete': {
      const result = notes.find((n) => n.id === op.id) ?? null;
      return { notes: deleteNote(notes, op.id), result };
    }
    case 'resolve': {
      if (typeof op.resolved !== 'boolean') throw new TypeError('resolved must be boolean');
      return applyOperation(notes, { op: 'update', id: op.id, patch: { resolved: op.resolved } });
    }
    case 'filter':
      return { notes, result: sortNotes(filterNotes(notes, { status: op.status, query: op.query })) };
    case 'serialize':
      return { notes, result: serializeNotes(notes) };
    case 'deserialize': {
      const parsed = deserializeNotes(op.json);
      return { notes: parsed, result: parsed };
    }
    default:
      throw new RangeError(`unknown operation: ${op.op}`);
  }
}
