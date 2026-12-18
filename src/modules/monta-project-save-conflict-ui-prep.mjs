// MontaCut project save-conflict detection & decision rules.
// Pure, DOM-free, JSON-serializable. Hashing, mtime, and file IO stay outside.
// Platform-dependent path handling lives ONLY in PLATFORMS (replaceable boundary).

export const CHOICES = Object.freeze(['overwrite', 'save-copy', 'reload']);
export const KINDS = Object.freeze(['same', 'external-modified', 'external-deleted']);

const makeCopyPath = (sep) => (projectPath) => {
  const idx = projectPath.lastIndexOf(sep);
  const dir = idx >= 0 ? projectPath.slice(0, idx + 1) : '';
  const file = idx >= 0 ? projectPath.slice(idx + 1) : projectPath;
  const dot = file.lastIndexOf('.');
  const stem = dot > 0 ? file.slice(0, dot) : file;
  const ext = dot > 0 ? file.slice(dot) : '';
  return `${dir}${stem} copy${ext}`;
};

export const PLATFORMS = Object.freeze({
  darwin: Object.freeze({ id: 'darwin', status: 'primary: tested mac baseline', sep: '/', copyPath: makeCopyPath('/') }),
  linux: Object.freeze({ id: 'linux', status: 'untested: mac-first policy', sep: '/', copyPath: makeCopyPath('/') }),
  win32: Object.freeze({ id: 'win32', status: 'untested: mac-first policy', sep: '\\', copyPath: makeCopyPath('\\') }),
});
export const MAC_ONLY = Object.freeze([
  'darwin is the only tested platform',
  'copy-path naming uses PLATFORMS[platform].copyPath; win32/linux behavior is untested',
]);

function fail(message) {
  throw new TypeError(`invalid input: ${message}`);
}
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
function assertHash(value, label) {
  if (typeof value !== 'string' || value.trim() === '') fail(`${label}.hash must be a non-empty string`);
  return value;
}
function assertMtime(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    fail(`${label}.modifiedAt must be a non-negative finite number`);
  }
  return value;
}
export function createBaseline(input) {
  if (!isObj(input)) fail('baseline must be an object');
  return Object.freeze({ hash: assertHash(input.hash, 'baseline'), modifiedAt: assertMtime(input.modifiedAt, 'baseline') });
}
function assertBaseline(input, label = 'baseline') {
  if (!isObj(input)) fail(`${label} must be an object`);
  assertHash(input.hash, label);
  assertMtime(input.modifiedAt, label);
  return input;
}
function assertDisk(input) {
  if (input === null) return null;
  if (!isObj(input)) fail('disk must be an object or null (deleted)');
  assertHash(input.hash, 'disk');
  assertMtime(input.modifiedAt, 'disk');
  return input;
}
function assertDirty(value) {
  if (value === undefined) return false;
  if (typeof value !== 'boolean') fail('dirty must be a boolean');
  return value;
}
/** Classify the on-disk state against the opened baseline snapshot. */
export function detectConflict(input) {
  if (!isObj(input)) fail('input must be an object');
  const baseline = assertBaseline(input.baseline);
  const disk = assertDisk(input.disk);
  const dirty = assertDirty(input.dirty);
  let kind;
  let timestampChanged = false;
  if (disk === null) kind = 'external-deleted';
  else if (disk.hash !== baseline.hash) kind = 'external-modified';
  else {
    kind = 'same';
    timestampChanged = disk.modifiedAt !== baseline.modifiedAt;
  }
  return Object.freeze({
    kind, conflict: kind !== 'same', dirty, timestampChanged,
    baselineHash: baseline.hash, diskHash: disk === null ? null : disk.hash,
  });
}

export function listChoices(kind) {
  if (!KINDS.includes(kind)) fail(`unknown conflict kind: ${String(kind)}`);
  return Object.freeze(kind === 'external-deleted' ? ['overwrite', 'save-copy'] : [...CHOICES]);
}

function recommend(kind, dirty) {
  if (kind === 'external-deleted') return 'overwrite';
  if (kind === 'same') return dirty ? 'overwrite' : 'reload';
  return dirty ? 'save-copy' : 'reload';
}

/** Pick a valid choice (default: recommendation) and map it to a next action. */
export function planDecision(input) {
  if (!isObj(input)) fail('input must be an object');
  const detection = detectConflict(input);
  const { kind, dirty } = detection;
  const availableChoices = listChoices(kind);
  const recommended = recommend(kind, dirty);
  const choice = input.choice === undefined ? recommended : input.choice;
  if (!CHOICES.includes(choice)) fail(`choice must be one of: ${CHOICES.join(', ')}`);
  if (!availableChoices.includes(choice)) fail(`choice "${choice}" is not valid for ${kind}`);

  const base = { ...detection, availableChoices, recommended, choice };
  if (choice === 'overwrite') {
    return Object.freeze({ ...base, action: 'write-file', target: 'project-file', source: 'local', overwrite: true });
  }
  if (choice === 'reload') {
    return Object.freeze({ ...base, action: 'load-file', target: 'project-file', source: 'disk', replaceBuffer: true, discardLocal: dirty });
  }
  const platform = input.platform === undefined ? 'darwin' : input.platform;
  const adapter = PLATFORMS[platform];
  if (!adapter) fail(`unknown platform: ${String(platform)}`);
  let copyPath = input.copyPath;
  if (copyPath !== undefined) {
    if (typeof copyPath !== 'string' || copyPath.trim() === '') fail('copyPath must be a non-empty string');
  } else {
    const { projectPath } = input;
    if (typeof projectPath !== 'string' || projectPath.trim() === '') fail('copyPath or projectPath is required for save-copy');
    copyPath = adapter.copyPath(projectPath.trim());
  }
  return Object.freeze({
    ...base, action: 'write-file', target: 'copy', source: 'local', overwrite: false, platform: adapter.id, copyPath,
  });
}
export function serializeState(input) {
  if (!isObj(input)) fail('state must be an object');
  const baseline = createBaseline(input.baseline);
  const disk = assertDisk(input.disk);
  const dirty = assertDirty(input.dirty);
  return JSON.stringify({ version: 1, baseline, disk, dirty });
}
export function deserializeState(json) {
  if (typeof json !== 'string') fail('json must be a string');
  let data;
  try {
    data = JSON.parse(json);
  } catch {
    fail('malformed state JSON');
  }
  if (!isObj(data) || data.version !== 1) fail('unsupported state payload');
  const baseline = createBaseline(data.baseline);
  const disk = assertDisk(data.disk);
  const dirty = assertDirty(data.dirty);
  return { baseline, disk, dirty };
}
/** JSON-in/JSON-out operations shared by UI, AI API, and recipes. */
export const OPERATIONS = Object.freeze({
  'detect-conflict': (p) => detectConflict(p),
  'list-choices': (p) => listChoices(p.kind),
  'plan-decision': (p) => planDecision(p),
  'serialize-state': (p) => serializeState(p),
  'deserialize-state': (p) => deserializeState(p.json),
});

export function runOperation(op, payload = {}) {
  if (typeof op !== 'string' || !Object.hasOwn(OPERATIONS, op)) fail(`unknown operation: ${String(op)}`);
  if (!isObj(payload)) fail('payload must be an object');
  return OPERATIONS[op](payload);
}
export function runInstruction(json) {
  if (typeof json !== 'string') fail('instruction must be a JSON string');
  let instruction;
  try {
    instruction = JSON.parse(json);
  } catch {
    fail('malformed instruction JSON');
  }
  if (!isObj(instruction)) fail('instruction must be an object with op and payload');
  return runOperation(instruction.op, instruction.payload ?? {});
}
