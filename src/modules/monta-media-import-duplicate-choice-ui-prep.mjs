// DOM-free media-import duplicate classifier + choice/plan state machine.
// Platform differences live only in PLATFORM_RULES + normalizePath (Mac baseline: darwin).

export const DUPLICATE_REASON = Object.freeze({
  SAME_HASH: 'same-hash',
  SAME_PATH: 'same-path',
  SAME_NAME_DIFFERENT_HASH: 'same-name-different-hash',
});

export const CHOICE = Object.freeze({
  SKIP: 'skip',
  REPLACE: 'replace',
  ADD_COPY: 'add-copy',
});

// Platform-dependent boundary. darwin is the development baseline.
export const PLATFORM_RULES = Object.freeze({
  darwin: Object.freeze({ caseSensitive: false, unicode: 'NFC' }), // mac default APFS/HFS+
  linux: Object.freeze({ caseSensitive: true, unicode: 'NFC' }),
  win32: Object.freeze({ caseSensitive: false, unicode: 'NFC' }),
});

export const DEFAULT_PLATFORM = 'darwin';
const CHOICES = new Set(Object.values(CHOICE));

function codedError(code, message, extra = {}) {
  const err = new Error(message);
  err.code = code;
  Object.assign(err, extra);
  return err;
}

export function normalizePath(input, { platform = DEFAULT_PLATFORM } = {}) {
  if (typeof input !== 'string' || !input.trim()) throw new TypeError('path must be a non-empty string');
  const rules = PLATFORM_RULES[platform] ?? PLATFORM_RULES.linux;
  const value = input.trim().replace(/\\/g, '/').normalize(rules.unicode);
  const drive = /^[A-Za-z]:/.exec(value);
  const prefix = drive ? `${value.slice(0, 2)}/` : value.startsWith('/') ? '/' : '';
  const parts = [];
  for (const part of value.slice(drive ? 2 : prefix.length).split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (parts.length && parts.at(-1) !== '..') parts.pop();
      else if (!prefix) parts.push('..');
    } else parts.push(part);
  }
  const out = prefix + parts.join('/') || '.';
  return rules.caseSensitive ? out : out.toLowerCase();
}

function hashKey(hash) {
  return typeof hash === 'string' ? hash.trim().toLowerCase() : '';
}

function displayName(item, platform) {
  return item.name || item.path.replace(/\\/g, '/').split('/').pop();
}

function assertIncoming(incoming, platform) {
  if (!Array.isArray(incoming)) throw new TypeError('incoming must be an array');
  const ids = new Set(), paths = new Set(), hashes = new Set();
  for (const item of incoming) {
    if (!item || typeof item.id !== 'string' || !item.id.trim()) {
      throw codedError('INVALID_ITEM', 'incoming item requires a non-empty id');
    }
    if (typeof item.path !== 'string' || !item.path.trim()) {
      throw codedError('INVALID_ITEM', `incoming item ${item.id} requires a non-empty path`);
    }
    const pathKey = normalizePath(item.path, { platform });
    const hash = hashKey(item.hash);
    if (ids.has(item.id)) throw codedError('DUPLICATE_INPUT', `duplicate incoming id: ${item.id}`);
    if (paths.has(pathKey)) throw codedError('DUPLICATE_INPUT', `duplicate incoming path: ${item.path}`);
    if (hash && hashes.has(hash)) throw codedError('DUPLICATE_INPUT', `duplicate incoming hash: ${item.hash}`);
    ids.add(item.id); paths.add(pathKey); if (hash) hashes.add(hash);
  }
}

export function classifyImport({ incoming, existing = [], platform = DEFAULT_PLATFORM } = {}) {
  assertIncoming(incoming, platform);
  if (!Array.isArray(existing)) throw new TypeError('existing must be an array');
  const byHash = new Map(), byPath = new Map(), byName = new Map();
  for (const item of existing) {
    const pathKey = normalizePath(item.path, { platform });
    const hash = hashKey(item.hash);
    if (hash && !byHash.has(hash)) byHash.set(hash, item);
    if (!byPath.has(pathKey)) byPath.set(pathKey, item);
    const name = pathKey.split('/').pop();
    if (name && !byName.has(name)) byName.set(name, item);
  }
  const items = incoming.map((item) => {
    const pathKey = normalizePath(item.path, { platform });
    const hash = hashKey(item.hash);
    const name = pathKey.split('/').pop();
    let reason = null, match = null;
    if (hash && byHash.has(hash)) [reason, match] = [DUPLICATE_REASON.SAME_HASH, byHash.get(hash)];
    else if (byPath.has(pathKey)) [reason, match] = [DUPLICATE_REASON.SAME_PATH, byPath.get(pathKey)];
    else if (byName.has(name)) [reason, match] = [DUPLICATE_REASON.SAME_NAME_DIFFERENT_HASH, byName.get(name)];
    return {
      id: item.id, path: item.path, name: displayName(item, platform), hash,
      pathKey, duplicate: Boolean(reason), reason, existingId: match ? String(match.id) : null,
    };
  });
  const duplicates = items.filter((item) => item.duplicate).length;
  return { platform, items, summary: { total: items.length, duplicates, unique: items.length - duplicates } };
}

export function createImportChoiceState(classification) {
  const duplicateIds = classification.items.filter((item) => item.duplicate).map((item) => item.id);
  return { version: 1, duplicateIds, choices: Object.fromEntries(duplicateIds.map((id) => [id, null])) };
}

export function createImportSession(options) {
  const classification = classifyImport(options);
  return { classification, state: createImportChoiceState(classification) };
}

function assertChoice(choice) {
  if (!CHOICES.has(choice)) throw codedError('INVALID_CHOICE', `unknown choice: ${choice}`);
}

export function setItemChoice(state, itemId, choice) {
  if (!Object.hasOwn(state.choices, itemId)) {
    throw codedError('UNKNOWN_ITEM', `not a duplicate item: ${itemId}`);
  }
  assertChoice(choice);
  return { ...state, choices: { ...state.choices, [itemId]: choice } };
}

export function setAllChoices(state, choice) {
  assertChoice(choice);
  return { ...state, choices: Object.fromEntries(state.duplicateIds.map((id) => [id, choice])) };
}

export function getMissingChoices(state) {
  return state.duplicateIds.filter((id) => !CHOICES.has(state.choices[id]));
}

export function canConfirm(state) {
  return getMissingChoices(state).length === 0;
}

export function buildImportPlan(classification, state) {
  const missingIds = getMissingChoices(state);
  if (missingIds.length) {
    throw codedError('INCOMPLETE_CHOICES', `choices required for: ${missingIds.join(', ')}`, { missingIds });
  }
  const operations = classification.items.map((item) => {
    const base = { id: item.id, path: item.path, hash: item.hash || null };
    if (!item.duplicate) return { op: 'import', ...base };
    const choice = state.choices[item.id];
    const dup = { ...base, reason: item.reason, existingId: item.existingId };
    if (choice === CHOICE.SKIP) return { op: 'skip', ...dup };
    if (choice === CHOICE.REPLACE) return { op: 'replace', ...dup };
    return { op: 'import-copy', ...dup };
  });
  const count = (op) => operations.filter((entry) => entry.op === op).length;
  return {
    version: 1,
    platform: classification.platform,
    operations,
    summary: { import: count('import'), skip: count('skip'), replace: count('replace'), importCopy: count('import-copy') },
  };
}

// Declarative command entry point for AI API / recipe callers.
export function executeImportCommand({ classification, state }, command) {
  if (!command || typeof command !== 'object') throw new TypeError('command must be an object');
  if (command.op === 'set-choice') return { classification, state: setItemChoice(state, command.itemId, command.choice) };
  if (command.op === 'set-all-choices') return { classification, state: setAllChoices(state, command.choice) };
  if (command.op === 'confirm') return { classification, state, plan: buildImportPlan(classification, state) };
  throw codedError('UNKNOWN_COMMAND', `unknown command op: ${command.op}`);
}
