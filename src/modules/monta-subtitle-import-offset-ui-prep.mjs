// Pure (DOM-free) subtitle import offset module.
// Queue cues are kept in input order; start times never go below 0.

export const OFFSET_SCHEMA = 'monta.subtitle.offset/v1';

export class OffsetInputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'OffsetInputError';
    this.code = 'INVALID_INPUT';
  }
}

const fail = (msg) => { throw new OffsetInputError(msg); };
const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);
const round3 = (v) => Math.round(v * 1000) / 1000;

export function validateCues(cues) {
  if (!Array.isArray(cues)) fail('cues must be an array');
  const seen = new Set();
  return cues.map((cue, i) => {
    if (!cue || typeof cue !== 'object' || Array.isArray(cue)) fail(`cue[${i}] must be an object`);
    const { start, end } = cue;
    if (!isFiniteNum(start) || !isFiniteNum(end)) fail(`cue[${i}] start/end must be finite numbers`);
    if (start < 0 || end < start) fail(`cue[${i}] must satisfy 0 <= start <= end`);
    const rawId = cue.id ?? `c${i}`;
    if (typeof rawId !== 'string' && typeof rawId !== 'number') fail(`cue[${i}].id must be string or number`);
    const id = String(rawId);
    if (seen.has(id)) fail(`duplicate cue id: ${id}`);
    seen.add(id);
    if (cue.text !== undefined && typeof cue.text !== 'string') fail(`cue[${i}].text must be a string`);
    return { ...cue, id, start, end };
  });
}

function normalizeTarget(target, cues) {
  if (target === 'all') return new Set(cues.map((_, i) => i));
  if (!Array.isArray(target)) fail('target must be "all" or an array');
  const selected = new Set();
  for (const item of target) {
    if (typeof item === 'number') {
      if (!Number.isInteger(item) || item < 0 || item >= cues.length) fail(`target index out of range: ${item}`);
      selected.add(item);
    } else if (typeof item === 'string') {
      const idx = cues.findIndex((c) => c.id === item);
      if (idx < 0) fail(`unknown target id: ${item}`);
      selected.add(idx);
    } else {
      fail('target entries must be index numbers or cue ids');
    }
  }
  return selected;
}

export function previewOffset(cues, { offsetMs, target = 'all' } = {}) {
  const list = validateCues(cues);
  if (!isFiniteNum(offsetMs)) fail('offsetMs must be a finite number');
  const selected = normalizeTarget(target, list);
  const diff = [];
  const out = list.map((cue, i) => {
    if (!selected.has(i)) return { ...cue };
    let start = cue.start + offsetMs;
    let end = cue.end + offsetMs;
    let clamped = false;
    if (start < 0) { // preserve duration when clamping start at 0
      end += -start;
      start = 0;
      clamped = true;
    }
    if (end < 0) { end = 0; clamped = true; }
    start = round3(start);
    end = round3(end);
    if (start !== cue.start || end !== cue.end || clamped) {
      diff.push({
        index: i, id: cue.id,
        startBefore: cue.start, startAfter: start,
        endBefore: cue.end, endAfter: end,
        deltaMs: round3(offsetMs), clamped,
      });
    }
    return { ...cue, start, end };
  });
  const warnings = [];
  for (let i = 0; i + 1 < out.length; i++) {
    const a = out[i], b = out[i + 1];
    if (a.end > b.start) {
      const beforeA = list[i], beforeB = list[i + 1];
      warnings.push({
        index: i, ids: [a.id, b.id],
        overlapMs: round3(a.end - b.start),
        newlyIntroduced: !(beforeA.end > beforeB.start),
      });
    }
  }
  return {
    cues: out, diff, warnings,
    changedCount: diff.length,
    clampedCount: diff.filter((d) => d.clamped).length,
  };
}

export function validateCommand(command) {
  if (!command || typeof command !== 'object' || Array.isArray(command)) fail('command must be an object');
  const keys = Object.keys(command);
  for (const k of keys) {
    if (!['schema', 'offsetMs', 'target'].includes(k)) fail(`unknown command field: ${k}`);
  }
  if (command.schema !== OFFSET_SCHEMA) fail(`unsupported schema: ${command.schema}`);
  if (!isFiniteNum(command.offsetMs)) fail('offsetMs must be a finite number');
  const target = command.target ?? 'all';
  if (target !== 'all' && !Array.isArray(target)) fail('target must be "all" or an array');
  if (Array.isArray(target)) {
    for (const t of target) {
      if (typeof t === 'string') continue;
      if (typeof t === 'number' && Number.isInteger(t) && t >= 0) continue;
      fail('target entries must be non-negative integer indices or cue ids');
    }
  }
  return { schema: OFFSET_SCHEMA, offsetMs: command.offsetMs, target: Array.isArray(target) ? [...target] : 'all' };
}

export function createOffsetCommand({ offsetMs, target = 'all' } = {}) {
  return validateCommand({ schema: OFFSET_SCHEMA, offsetMs, target });
}

export function serializeCommand(command) {
  return JSON.stringify(validateCommand(command));
}

export function parseCommand(input) {
  let raw = input;
  if (typeof input === 'string') {
    try { raw = JSON.parse(input); } catch { fail('command is not valid JSON'); }
  }
  return validateCommand(raw);
}

export function applyOffsetCommand(cues, command) {
  const { offsetMs, target } = parseCommand(command);
  return previewOffset(cues, { offsetMs, target });
}

export function serializeCues(cues) {
  return JSON.stringify(validateCues(cues));
}

export function parseCues(input) {
  let raw = input;
  if (typeof input === 'string') {
    try { raw = JSON.parse(input); } catch { fail('cues are not valid JSON'); }
  }
  return validateCues(raw);
}
