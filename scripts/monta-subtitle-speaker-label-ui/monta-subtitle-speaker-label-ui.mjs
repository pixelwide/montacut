/**
 * monta-subtitle-speaker-label-ui.mjs
 * Pure, DOM-free speaker registry + name-label UI state for MontaCut subtitles.
 * Immutable: every operation returns a new frozen state and never mutates input.
 *
 * State: { version: 1, labelsVisible, palette, speakers: [{ id, name, color, labelVisible }] }
 * Rules:
 *   - id: /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/, unique.
 *   - name: trimmed 1..60 chars, unique (case-insensitive); invalid input throws.
 *   - color: #rrggbb (lowercased), unique across speakers.
 *   - registerSpeaker / suggestColor avoid conflicts (first free palette color,
 *     then deterministic generated hex when palette is exhausted).
 *   - setSpeakerColor swaps colors when the requested color is already taken.
 */

export const STATE_VERSION = 1;
export const MAX_NAME_LENGTH = 60;
export const MAX_SPEAKERS = 64;
export const PALETTE = Object.freeze([
  '#e11d48', '#2563eb', '#16a34a', '#d97706',
  '#7c3aed', '#0891b2', '#db2777', '#65a30d',
]);

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function assertState(state) {
  if (!state || typeof state !== 'object' || !Array.isArray(state.speakers)) throw new TypeError('state must be a speaker-label state');
}
function normId(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new RangeError(`invalid speaker id: ${id}`);
  return id;
}
function normName(name) {
  if (typeof name !== 'string') throw new TypeError('speaker name must be a string');
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_NAME_LENGTH) throw new RangeError(`speaker name must be 1..${MAX_NAME_LENGTH} chars`);
  return trimmed;
}
function normColor(color) {
  if (typeof color !== 'string' || !COLOR_RE.test(color)) throw new RangeError(`invalid color: ${color}`);
  return color.toLowerCase();
}
function normBool(value, name) {
  if (typeof value !== 'boolean') throw new TypeError(`${name} must be a boolean`);
  return value;
}
function normPalette(palette) {
  if (!Array.isArray(palette) || palette.length === 0) throw new RangeError('palette must be a non-empty array');
  const out = palette.map(normColor);
  if (new Set(out).size !== out.length) throw new RangeError('palette colors must be unique');
  return Object.freeze(out);
}
function replaceSpeaker(state, id, patch) {
  const sid = normId(id);
  if (!state.speakers.some((s) => s.id === sid)) throw new RangeError(`unknown speaker: ${sid}`);
  const speakers = state.speakers.map((s) => (s.id === sid ? Object.freeze({ ...s, ...patch }) : s));
  return Object.freeze({ ...state, speakers: Object.freeze(speakers) });
}

export function createState(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('options must be an object');
  const labelsVisible = options.labelsVisible === undefined ? true : normBool(options.labelsVisible, 'labelsVisible');
  const palette = normPalette(options.palette === undefined ? PALETTE : options.palette);
  const rawSpeakers = options.speakers === undefined ? [] : options.speakers;
  if (!Array.isArray(rawSpeakers)) throw new TypeError('speakers must be an array');
  if (rawSpeakers.length > MAX_SPEAKERS) throw new RangeError(`too many speakers (max ${MAX_SPEAKERS})`);
  const ids = new Set(), names = new Set(), colors = new Set();
  const speakers = rawSpeakers.map((raw) => {
    if (!raw || typeof raw !== 'object') throw new TypeError('speaker must be an object');
    const id = normId(raw.id);
    if (ids.has(id)) throw new RangeError(`duplicate speaker id: ${id}`);
    ids.add(id);
    const name = normName(raw.name);
    const nameKey = name.toLowerCase();
    if (names.has(nameKey)) throw new RangeError(`duplicate speaker name: ${name}`);
    names.add(nameKey);
    const color = normColor(raw.color);
    if (colors.has(color)) throw new RangeError(`duplicate speaker color: ${color}`);
    colors.add(color);
    const labelVisible = raw.labelVisible === undefined ? true : normBool(raw.labelVisible, 'labelVisible');
    return Object.freeze({ id, name, color, labelVisible });
  });
  return Object.freeze({ version: STATE_VERSION, labelsVisible, palette, speakers: Object.freeze(speakers) });
}

export function suggestColor(state, excludeId = null) {
  assertState(state);
  const used = new Set(state.speakers.filter((s) => s.id !== excludeId).map((s) => s.color));
  for (const color of state.palette) if (!used.has(color)) return color;
  let seed = used.size + 1;
  for (;;) {
    const hex = `#${(((seed * 2654435761) >>> 0) & 0xffffff).toString(16).padStart(6, '0')}`;
    if (!used.has(hex)) return hex;
    seed += 1;
  }
}

export function registerSpeaker(state, input) {
  assertState(state);
  if (!input || typeof input !== 'object') throw new TypeError('speaker input must be an object');
  if (state.speakers.length >= MAX_SPEAKERS) throw new RangeError('speaker limit reached');
  const id = normId(input.id);
  if (state.speakers.some((s) => s.id === id)) throw new RangeError(`speaker already exists: ${id}`);
  const name = normName(input.name);
  if (state.speakers.some((s) => s.name.toLowerCase() === name.toLowerCase())) throw new RangeError(`duplicate speaker name: ${name}`);
  const labelVisible = input.labelVisible === undefined ? true : normBool(input.labelVisible, 'labelVisible');
  const requested = input.color === undefined ? null : normColor(input.color);
  const color = requested === null || state.speakers.some((s) => s.color === requested) ? suggestColor(state) : requested;
  const speaker = Object.freeze({ id, name, color, labelVisible });
  return Object.freeze({ ...state, speakers: Object.freeze([...state.speakers, speaker]) });
}

export function removeSpeaker(state, id) {
  assertState(state);
  const sid = normId(id);
  if (!state.speakers.some((s) => s.id === sid)) throw new RangeError(`unknown speaker: ${sid}`);
  return Object.freeze({ ...state, speakers: Object.freeze(state.speakers.filter((s) => s.id !== sid)) });
}

export function setLabelsVisible(state, visible) {
  assertState(state);
  return Object.freeze({ ...state, labelsVisible: normBool(visible, 'labelsVisible') });
}

export function setSpeakerLabelVisible(state, id, visible) {
  assertState(state);
  return replaceSpeaker(state, id, { labelVisible: normBool(visible, 'visible') });
}

export function renameSpeaker(state, id, name) {
  assertState(state);
  const sid = normId(id);
  const nextName = normName(name);
  const target = state.speakers.find((s) => s.id === sid);
  if (!target) throw new RangeError(`unknown speaker: ${sid}`);
  if (state.speakers.some((s) => s.id !== sid && s.name.toLowerCase() === nextName.toLowerCase())) throw new RangeError(`duplicate speaker name: ${nextName}`);
  return target.name === nextName ? state : replaceSpeaker(state, sid, { name: nextName });
}

export function bulkRenameSpeakers(state, renames) {
  assertState(state);
  let entries;
  if (Array.isArray(renames)) {
    entries = renames.map((r) => {
      if (!r || typeof r !== 'object') throw new TypeError('rename entry must be an object');
      return [normId(r.id), normName(r.name)];
    });
  } else if (renames && typeof renames === 'object') {
    entries = Object.entries(renames).map(([id, name]) => [normId(id), normName(name)]);
  } else throw new TypeError('renames must be an array or object');
  if (entries.length === 0) return state;
  const byId = new Map(state.speakers.map((s) => [s.id, s]));
  const nextNames = new Map(state.speakers.map((s) => [s.id, s.name]));
  const seenIds = new Set();
  for (const [id, name] of entries) {
    if (!byId.has(id)) throw new RangeError(`unknown speaker: ${id}`);
    if (seenIds.has(id)) throw new RangeError(`duplicate rename target: ${id}`);
    seenIds.add(id);
    nextNames.set(id, name);
  }
  const seenNames = new Set();
  for (const name of nextNames.values()) {
    const key = name.toLowerCase();
    if (seenNames.has(key)) throw new RangeError(`duplicate speaker name: ${name}`);
    seenNames.add(key);
  }
  return replaceNames(state, nextNames);
}

function replaceNames(state, nextNames) {
  const speakers = state.speakers.map((s) => Object.freeze({ ...s, name: nextNames.get(s.id) }));
  return Object.freeze({ ...state, speakers: Object.freeze(speakers) });
}

export function setSpeakerColor(state, id, color) {
  assertState(state);
  const sid = normId(id);
  const requested = normColor(color);
  const target = state.speakers.find((s) => s.id === sid);
  if (!target) throw new RangeError(`unknown speaker: ${sid}`);
  if (target.color === requested) return state;
  const owner = state.speakers.find((s) => s.id !== sid && s.color === requested);
  if (!owner) return replaceSpeaker(state, sid, { color: requested });
  const speakers = state.speakers.map((s) => {
    if (s.id === sid) return Object.freeze({ ...s, color: requested });
    if (s.id === owner.id) return Object.freeze({ ...s, color: target.color });
    return s;
  });
  return Object.freeze({ ...state, speakers: Object.freeze(speakers) });
}

export function getSpeaker(state, id) {
  assertState(state);
  return state.speakers.find((s) => s.id === normId(id)) ?? null;
}

export function getSpeakerLabel(state, id) {
  assertState(state);
  const sid = normId(id);
  const speaker = state.speakers.find((s) => s.id === sid);
  if (!speaker) throw new RangeError(`unknown speaker: ${sid}`);
  if (!state.labelsVisible || !speaker.labelVisible) return null;
  return Object.freeze({ id: speaker.id, text: speaker.name, color: speaker.color });
}

export function serializeState(state) {
  assertState(state);
  const clean = createState({ labelsVisible: state.labelsVisible, palette: state.palette, speakers: state.speakers });
  const speakers = clean.speakers.map((s) => ({ id: s.id, name: s.name, color: s.color, labelVisible: s.labelVisible }));
  return JSON.stringify({ version: clean.version, labelsVisible: clean.labelsVisible, palette: [...clean.palette], speakers });
}
export function deserializeState(json) {
  if (typeof json !== 'string') throw new TypeError('serialized state must be a string');
  let parsed;
  try { parsed = JSON.parse(json); } catch { throw new RangeError('invalid JSON'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new RangeError('serialized state must be an object');
  if (parsed.version !== STATE_VERSION) throw new RangeError(`unsupported version: ${parsed.version}`);
  return createState(parsed);
}
