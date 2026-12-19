// Pure, DOM-free import duplicate detection + skip/replace/keep-both decision logic.
export const STATE_VERSION = 1;
export const CHOICES = Object.freeze(['skip', 'replace', 'keep-both']);
export const COMMANDS = Object.freeze({
  setChoice: Object.freeze({ op: 'set-choice', params: ['itemId', 'choice'] }), setAll: Object.freeze({ op: 'set-all', params: ['choice'] }),
});
// Platform boundary: Mac (`darwin`) is the development baseline. Add other platforms here only.
export const PLATFORM_RULES = Object.freeze({ darwin: Object.freeze({ unicode: 'NFC', caseSensitive: false, separator: '/', baseline: true }) });

const fail = (msg) => { throw new TypeError(msg); };
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const toFile = ({ id, path, size, mtimeMs }) => ({ id, path, size, mtimeMs });
const assertObject = (v, label) => { if (!isObject(v)) fail(`${label} must be an object`); };
const assertId = (v, label) => (typeof v !== 'string' || v.trim() === '' ? fail(`${label} must be a non-empty string`) : v);
const assertUint = (v, label) => (!Number.isInteger(v) || v < 0 ? fail(`${label} must be a non-negative integer`) : v);
const assertChoice = (v) => (CHOICES.includes(v) ? v : fail(`choice must be one of: ${CHOICES.join(', ')}`));

export function normalizePath(value, platform = 'darwin') {
  if (typeof value !== 'string' || value.trim() === '') fail('path must be a non-empty string');
  const rule = PLATFORM_RULES[platform];
  if (!rule) fail(`unsupported platform: ${String(platform)}`);
  let out = value.normalize(rule.unicode).replace(/\\/g, rule.separator).replace(/\/+/g, '/');
  if (out.length > 1 && out.endsWith('/')) out = out.slice(0, -1);
  return rule.caseSensitive ? out : out.toLowerCase();
}
function readFile(raw, label, platform) {
  assertObject(raw, label);
  const id = assertId(raw.id, `${label}.id`);
  if (typeof raw.path !== 'string' || raw.path.trim() === '') fail(`${label}.path must be a non-empty string`);
  const size = assertUint(raw.size, `${label}.size`), mtimeMs = assertUint(raw.mtimeMs, `${label}.mtimeMs`);
  const normPath = normalizePath(raw.path, platform);
  return { id, path: raw.path, size, mtimeMs, normPath, key: `${normPath}|${size}|${mtimeMs}` };
}
function normalizeInput(input) {
  assertObject(input, 'input');
  const platform = input.platform === undefined ? 'darwin' : input.platform;
  if (!PLATFORM_RULES[platform]) fail(`unsupported platform: ${String(platform)}`);
  if (!Array.isArray(input.incoming)) fail('incoming must be an array');
  const existingRaw = input.existing === undefined ? [] : input.existing;
  const clipsRaw = input.clips === undefined ? [] : input.clips;
  if (!Array.isArray(existingRaw)) fail('existing must be an array');
  if (!Array.isArray(clipsRaw)) fail('clips must be an array');
  const existing = existingRaw.map((raw, i) => readFile(raw, `existing[${i}]`, platform));
  const incoming = input.incoming.map((raw, i) => readFile(raw, `incoming[${i}]`, platform));
  const existingIds = new Set(), existingByKey = new Map();
  for (const f of existing) {
    if (existingIds.has(f.id)) fail(`duplicate existing id: ${f.id}`);
    existingIds.add(f.id);
    if (!existingByKey.has(f.key)) existingByKey.set(f.key, f);
  }
  const incomingIds = new Set(), incomingPaths = new Set();
  for (const f of incoming) {
    if (incomingIds.has(f.id)) fail(`duplicate incoming id: ${f.id}`);
    if (existingIds.has(f.id)) fail(`incoming id collides with existing: ${f.id}`);
    if (incomingPaths.has(f.normPath)) fail(`duplicate incoming path: ${f.path}`);
    incomingIds.add(f.id); incomingPaths.add(f.normPath);
  }
  const clipIds = new Set();
  const clips = clipsRaw.map((raw, i) => {
    assertObject(raw, `clips[${i}]`);
    const id = assertId(raw.id, `clips[${i}].id`);
    const mediaId = assertId(raw.mediaId, `clips[${i}].mediaId`);
    if (clipIds.has(id)) fail(`duplicate clip id: ${id}`);
    if (!existingIds.has(mediaId)) fail(`unknown media reference in clips[${i}]: ${mediaId}`);
    clipIds.add(id);
    return { id, mediaId };
  });
  const items = incoming.map((f) => {
    const m = existingByKey.get(f.key);
    return { id: f.id, status: m ? 'duplicate' : 'new', existingId: m ? m.id : null, key: f.key };
  });
  return { platform, existing, incoming, clips, items };
}
export function classifyImport(input) {
  const { platform, items } = normalizeInput(input);
  return { platform, items };
}
export function createImportState(input) {
  const n = normalizeInput(input), choices = {};
  for (const item of n.items) if (item.status === 'duplicate') choices[item.id] = null;
  return { version: STATE_VERSION, platform: n.platform, existing: n.existing.map(toFile),
    incoming: n.incoming.map(toFile), clips: n.clips.map((c) => ({ ...c })), choices };
}
function validateState(state) {
  assertObject(state, 'state');
  if (state.version !== STATE_VERSION) fail('unsupported state version');
  if (!isObject(state.choices)) fail('state.choices must be an object');
  const n = normalizeInput(state);
  const duplicates = n.items.filter((i) => i.status === 'duplicate').map((i) => i.id);
  if (Object.keys(state.choices).length !== duplicates.length) fail('state.choices does not match duplicates');
  for (const id of duplicates) {
    if (!Object.prototype.hasOwnProperty.call(state.choices, id)) fail(`state.choices missing duplicate: ${id}`);
    if (state.choices[id] !== null) assertChoice(state.choices[id]);
  }
  return n;
}
export function setChoice(state, itemId, choice) {
  const n = validateState(state);
  assertId(itemId, 'itemId');
  assertChoice(choice);
  if (!n.items.some((i) => i.id === itemId && i.status === 'duplicate')) fail(`incoming item is not a duplicate: ${itemId}`);
  return { ...state, choices: { ...state.choices, [itemId]: choice } };
}
export function setAllChoices(state, choice) {
  const n = validateState(state);
  assertChoice(choice);
  const choices = { ...state.choices };
  for (const item of n.items) if (item.status === 'duplicate') choices[item.id] = choice;
  return { ...state, choices };
}
export function getMissingChoices(state) {
  const n = validateState(state);
  return n.items.filter((i) => i.status === 'duplicate' && state.choices[i.id] === null).map((i) => i.id);
}
export function buildPlan(state) {
  const n = validateState(state);
  const missing = getMissingChoices(state);
  if (missing.length) fail(`missing choices for: ${missing.join(', ')}`);
  const nextMedia = n.existing.map(toFile), clips = n.clips.map((c) => ({ ...c })), refs = new Map();
  for (const clip of clips) {
    if (!refs.has(clip.mediaId)) refs.set(clip.mediaId, []);
    refs.get(clip.mediaId).push(clip.id);
  }
  const incomingById = new Map(n.incoming.map((f) => [f.id, f])), operations = [], preservedReferences = [];
  for (const item of n.items) {
    const inc = incomingById.get(item.id);
    if (item.status === 'new') {
      operations.push({ op: 'import', incomingId: item.id, mediaId: item.id });
      nextMedia.push(toFile(inc));
    } else if (state.choices[item.id] === 'skip') {
      operations.push({ op: 'skip', incomingId: item.id, existingId: item.existingId });
    } else if (state.choices[item.id] === 'replace') {
      const idx = nextMedia.findIndex((m) => m.id === item.existingId);
      nextMedia[idx] = { id: item.existingId, path: inc.path, size: inc.size, mtimeMs: inc.mtimeMs };
      const clipIds = [...(refs.get(item.existingId) || [])];
      operations.push({
        op: 'replace', incomingId: item.id, existingId: item.existingId, mediaId: item.existingId,
        preserveReferences: true, referenceCount: clipIds.length, clipIds,
      });
      if (clipIds.length) preservedReferences.push({ existingId: item.existingId, incomingId: item.id, clipIds });
    } else {
      operations.push({ op: 'keep-both', incomingId: item.id, existingId: item.existingId, mediaId: item.id });
      nextMedia.push(toFile(inc));
    }
  }
  const mediaIds = new Set(nextMedia.map((m) => m.id));
  const danglingClipIds = clips.filter((c) => !mediaIds.has(c.mediaId)).map((c) => c.id);
  return { operations, media: nextMedia, clips, preservedReferences, danglingClipIds };
}
export function executeCommand(state, command) {
  validateState(state);
  assertObject(command, 'command');
  if (command.op === 'set-choice') return setChoice(state, command.itemId, command.choice);
  if (command.op === 'set-all') return setAllChoices(state, command.choice);
  return fail(`unsupported command: ${String(command.op)}`);
}
export function runRecipe(input, commands) {
  if (!Array.isArray(commands)) fail('commands must be an array');
  let state = createImportState(input);
  for (const command of commands) state = executeCommand(state, command);
  return { state, plan: buildPlan(state) };
}
export function serializeImportState(state) {
  validateState(state);
  return JSON.stringify(state);
}
export function deserializeImportState(serialized) {
  if (typeof serialized !== 'string') fail('serialized state must be a string');
  let parsed;
  try { parsed = JSON.parse(serialized); } catch { fail('serialized state must be valid JSON'); }
  validateState(parsed);
  return {
    version: parsed.version, platform: parsed.platform, existing: parsed.existing.map(toFile),
    incoming: parsed.incoming.map(toFile), clips: parsed.clips.map((c) => ({ id: c.id, mediaId: c.mediaId })),
    choices: { ...parsed.choices },
  };
}
