// Pure, DOM-free batch subtitle style application for MontaCut.
// No platform-specific code: identical behavior on macOS (dev baseline), Windows, Linux.
// style = { fontSize, textColor, backgroundColor, position }
// cue   = { id, style, overrides? }; effective style = { ...style, ...overrides }

export const SCHEMA_VERSION = 1;
export const COMMAND_TYPE = 'subtitle.style.batch';
export const STYLE_FIELDS = Object.freeze(['fontSize', 'textColor', 'backgroundColor', 'position']);
export const POSITIONS = Object.freeze([
  'top-left', 'top-center', 'top-right',
  'middle-left', 'middle-center', 'middle-right',
  'bottom-left', 'bottom-center', 'bottom-right',
]);
export const FONT_SIZE_RANGE = Object.freeze({ min: 8, max: 200 });

const HEX = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function normalizeField(field, value) {
  if (field === 'fontSize') {
    if (!isNum(value) || value < FONT_SIZE_RANGE.min || value > FONT_SIZE_RANGE.max) {
      throw new RangeError(`fontSize must be a number in ${FONT_SIZE_RANGE.min}..${FONT_SIZE_RANGE.max}`);
    }
    return value;
  }
  if (field === 'position') {
    if (!POSITIONS.includes(value)) throw new RangeError(`position must be one of ${POSITIONS.join(', ')}`);
    return value;
  }
  if (typeof value !== 'string' || !HEX.test(value)) {
    throw new TypeError(`${field} must be #RRGGBB or #RRGGBBAA`);
  }
  return value.toLowerCase();
}

export function validateStyle(style, { partial = false } = {}) {
  if (!isObj(style)) throw new TypeError('style must be an object');
  if (!partial && STYLE_FIELDS.some((f) => !(f in style))) {
    throw new TypeError(`style requires ${STYLE_FIELDS.join(', ')}`);
  }
  for (const key of Object.keys(style)) {
    if (!STYLE_FIELDS.includes(key)) throw new TypeError(`unknown style field: ${key}`);
  }
  const out = {};
  for (const f of STYLE_FIELDS) if (f in style) out[f] = normalizeField(f, style[f]);
  return out;
}

function validateScope(scope) {
  if (!isObj(scope)) throw new TypeError('scope must be an object');
  if (scope.type === 'all') return { type: 'all' };
  if (scope.type === 'selected') {
    if (!Array.isArray(scope.cueIds)) throw new TypeError('scope.cueIds must be an array');
    if (scope.cueIds.some((id) => typeof id !== 'string' || id.trim() === '')) {
      throw new TypeError('scope.cueIds must contain non-empty strings');
    }
    if (new Set(scope.cueIds).size !== scope.cueIds.length) {
      throw new RangeError('scope.cueIds must be unique');
    }
    return { type: 'selected', cueIds: [...scope.cueIds] };
  }
  throw new RangeError("scope.type must be 'all' or 'selected'");
}

function normalizeCue(cue) {
  if (!isObj(cue)) throw new TypeError('cue must be an object');
  if (typeof cue.id !== 'string' || cue.id.trim() === '') {
    throw new TypeError('cue.id must be a non-empty string');
  }
  const style = validateStyle(cue.style);
  const overrides = cue.overrides === undefined ? {} : validateStyle(cue.overrides, { partial: true });
  return { id: cue.id, style, overrides };
}

function normalizeCommand(command) {
  if (!isObj(command)) throw new TypeError('command must be an object');
  if (command.type !== COMMAND_TYPE) throw new TypeError(`command.type must be '${COMMAND_TYPE}'`);
  if (command.version !== SCHEMA_VERSION) {
    throw new RangeError(`command.version must be ${SCHEMA_VERSION}`);
  }
  const preserveOverrides = command.preserveOverrides ?? true;
  if (typeof preserveOverrides !== 'boolean') throw new TypeError('preserveOverrides must be a boolean');
  const style = validateStyle(command.style, { partial: true });
  if (Object.keys(style).length === 0) throw new RangeError('style patch must include at least one field');
  return {
    type: COMMAND_TYPE,
    version: SCHEMA_VERSION,
    scope: validateScope(command.scope),
    style,
    preserveOverrides,
  };
}

export function buildBatchCommand({ scope, style, preserveOverrides = true } = {}) {
  return normalizeCommand({ type: COMMAND_TYPE, version: SCHEMA_VERSION, scope, style, preserveOverrides });
}

export function applyBatchStyle(cues, command) {
  const cmd = normalizeCommand(command);
  if (!Array.isArray(cues)) throw new TypeError('cues must be an array');
  const normalized = cues.map(normalizeCue);
  if (new Set(normalized.map((c) => c.id)).size !== normalized.length) {
    throw new RangeError('cue.id values must be unique');
  }
  const wanted = cmd.scope.type === 'all' ? null : new Set(cmd.scope.cueIds);
  const seen = new Set();
  const changes = [];
  let matched = 0;
  const nextCues = normalized.map((cue) => {
    if (wanted && !wanted.has(cue.id)) return cue;
    matched += 1;
    seen.add(cue.id);
    const before = { ...cue.style, ...cue.overrides };
    const style = { ...cue.style, ...cmd.style };
    const hadOverrides = Object.keys(cue.overrides).length > 0;
    const overrides = cmd.preserveOverrides ? { ...cue.overrides } : {};
    const after = { ...style, ...overrides };
    const changedFields = STYLE_FIELDS.filter((f) => before[f] !== after[f]);
    const overridesCleared = !cmd.preserveOverrides && hadOverrides;
    const maskedFields = cmd.preserveOverrides
      ? STYLE_FIELDS.filter((f) => f in cmd.style && f in cue.overrides)
      : [];
    if (changedFields.length || overridesCleared) {
      changes.push({ cueId: cue.id, before, after, changedFields, maskedFields, overridesCleared });
    }
    return { id: cue.id, style, overrides };
  });
  const missingIds = wanted ? cmd.scope.cueIds.filter((id) => !seen.has(id)) : [];
  const summary = {
    targeted: wanted ? wanted.size : normalized.length,
    matched,
    changed: changes.length,
    unchanged: matched - changes.length,
    missingIds,
  };
  return { command: cmd, cues: nextCues, changes, summary };
}

export function serializeCommand(command) {
  return JSON.stringify(normalizeCommand(command));
}

export function deserializeCommand(raw) {
  if (typeof raw !== 'string') throw new TypeError('serialized command must be a string');
  return normalizeCommand(JSON.parse(raw));
}
