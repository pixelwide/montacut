// Pure, DOM-free state module for large-file import progress, cancel cleanup, and partial-failure policy.
// Platform-neutral (no fs/path/OS APIs); AI API/recipe calls applyOperations with JSON op arrays.
export const VERSION = 1;
export const FILE_STATES = Object.freeze(['pending', 'processing', 'done', 'failed', 'canceled']);
export const CANCEL_POLICIES = Object.freeze(['keep-completed', 'keep-all', 'remove-all']);
export const FAILURE_POLICIES = Object.freeze(['continue', 'halt']);
export const OP_TYPES = Object.freeze(['enqueue', 'start', 'advance', 'complete', 'fail', 'cancel', 'resume', 'setPolicy']);
const DEFAULT_POLICY = Object.freeze({ onCancel: 'keep-completed', onFileFailure: 'continue' });
const fail = (msg) => { throw new Error(`monta-import: ${msg}`); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v) => typeof v === 'string' && v.length > 0;
const clone = (s) => ({ version: s.version, policy: { ...s.policy }, halted: s.halted, files: s.files.map((f) => ({ ...f })) });
export function validatePolicy(policy) {
  if (!isObj(policy)) fail('policy must be an object');
  for (const k of Object.keys(policy)) {
    if (k !== 'onCancel' && k !== 'onFileFailure') fail(`unknown policy key: ${k}`);
  }
  const merged = { ...DEFAULT_POLICY, ...policy };
  if (!CANCEL_POLICIES.includes(merged.onCancel)) fail(`invalid onCancel: ${merged.onCancel}`);
  if (!FAILURE_POLICIES.includes(merged.onFileFailure)) fail(`invalid onFileFailure: ${merged.onFileFailure}`);
  return merged;
}

function validateFile(f) {
  if (!isObj(f) || !isStr(f.id)) fail('file needs non-empty string id');
  if (!FILE_STATES.includes(f.state)) fail(`invalid state for ${f.id}: ${f.state}`);
  if (!isNum(f.bytesTotal) || f.bytesTotal < 0) fail(`invalid bytesTotal for ${f.id}`);
  if (!isNum(f.bytesDone) || f.bytesDone < 0 || f.bytesDone > f.bytesTotal) fail(`invalid bytesDone for ${f.id}`);
  if (typeof f.kept !== 'boolean') fail(`kept must be boolean for ${f.id}`);
  if (f.error !== null && typeof f.error !== 'string') fail(`error must be string or null for ${f.id}`);
  if (f.state === 'done' && f.bytesDone !== f.bytesTotal) fail(`done file ${f.id} must be fully transferred`);
  return { id: f.id, state: f.state, bytesTotal: f.bytesTotal, bytesDone: f.bytesDone, kept: f.kept, error: f.error };
}
export function validateState(state) {
  if (!isObj(state)) fail('state must be an object');
  if (state.version !== VERSION) fail(`unsupported version: ${state.version}`);
  if (!Array.isArray(state.files)) fail('files must be an array');
  if (typeof state.halted !== 'boolean') fail('halted must be boolean');
  const policy = validatePolicy(state.policy);
  const seen = new Set();
  const files = state.files.map((f) => {
    const out = validateFile(f);
    if (seen.has(out.id)) fail(`duplicate file id: ${out.id}`);
    seen.add(out.id);
    return out;
  });
  return { version: VERSION, policy, halted: state.halted, files };
}
export function createState(input = {}) {
  if (!isObj(input)) fail('input must be an object');
  const filesIn = input.files ?? [];
  if (!Array.isArray(filesIn)) fail('files must be an array');
  const files = filesIn.map((f) => {
    if (!isObj(f)) fail('file must be an object');
    const bytesTotal = f.bytesTotal ?? 0;
    if (!isNum(bytesTotal) || bytesTotal < 0) fail(`invalid bytesTotal for ${f.id}`);
    return { id: f.id, state: 'pending', bytesTotal, bytesDone: 0, kept: true, error: null };
  });
  return validateState({ version: VERSION, policy: input.policy ?? {}, halted: false, files });
}
export function applyOperation(state, op) {
  const next = clone(validateState(state));
  if (!isObj(op) || !OP_TYPES.includes(op.type)) fail(`invalid operation: ${isObj(op) ? op.type : typeof op}`);
  const find = (id) => {
    const f = next.files.find((x) => x.id === id);
    if (!f) fail(`unknown file id: ${id}`);
    return f;
  };
  switch (op.type) {
    case 'enqueue': {
      if (!Array.isArray(op.files) || op.files.length === 0) fail('enqueue needs non-empty files array');
      if (next.halted) fail('cannot enqueue while halted; resume first');
      for (const raw of op.files) {
        if (!isObj(raw) || !isStr(raw.id)) fail('file needs non-empty string id');
        if (next.files.some((f) => f.id === raw.id)) fail(`duplicate file id: ${raw.id}`);
        const bytesTotal = raw.bytesTotal ?? 0;
        if (!isNum(bytesTotal) || bytesTotal < 0) fail(`invalid bytesTotal for ${raw.id}`);
        next.files.push({ id: raw.id, state: 'pending', bytesTotal, bytesDone: 0, kept: true, error: null });
      }
      break;
    }
    case 'start': {
      const f = find(op.id);
      if (next.halted) fail('cannot start while halted; resume first');
      if (f.state !== 'pending') fail(`cannot start ${f.id} from ${f.state}`);
      f.state = 'processing';
      f.kept = true;
      break;
    }
    case 'advance': {
      const f = find(op.id);
      if (f.state !== 'processing') fail(`cannot advance ${f.id} from ${f.state}`);
      if (!isNum(op.bytes) || op.bytes < 0) fail('advance bytes must be a non-negative number');
      f.bytesDone = Math.min(f.bytesTotal, f.bytesDone + op.bytes);
      break;
    }
    case 'complete': {
      const f = find(op.id);
      if (f.state !== 'processing') fail(`cannot complete ${f.id} from ${f.state}`);
      Object.assign(f, { state: 'done', bytesDone: f.bytesTotal, kept: true, error: null });
      break;
    }
    case 'fail': {
      const f = find(op.id);
      if (f.state !== 'processing') fail(`cannot fail ${f.id} from ${f.state}`);
      if (op.error !== undefined && op.error !== null && typeof op.error !== 'string') fail('fail error must be a string');
      Object.assign(f, { state: 'failed', kept: false, error: op.error ?? 'unknown error' });
      if (next.policy.onFileFailure === 'halt') next.halted = true;
      break;
    }
    case 'cancel': {
      if (!next.files.some((f) => f.state === 'pending' || f.state === 'processing')) fail('nothing to cancel');
      for (const f of next.files) {
        if (f.state === 'done') { f.kept = next.policy.onCancel !== 'remove-all'; continue; }
        if (f.state !== 'pending' && f.state !== 'processing') continue;
        const wasPartial = f.state === 'processing';
        f.state = 'canceled';
        f.kept = next.policy.onCancel === 'keep-all' || (!wasPartial && next.policy.onCancel === 'keep-completed');
      }
      next.halted = false;
      break;
    }
    case 'resume':
      if (!next.halted) fail('state is not halted');
      next.halted = false;
      break;
    case 'setPolicy':
      if (!isObj(op.policy)) fail('setPolicy needs policy object');
      next.policy = validatePolicy({ ...next.policy, ...op.policy });
      break;
  }
  return validateState(next);
}
export function applyOperations(state, ops) {
  if (!Array.isArray(ops)) fail('operations must be an array');
  return ops.reduce((acc, op) => applyOperation(acc, op), validateState(state));
}
export const runRecipe = applyOperations;
export function statusOf(state) {
  const s = validateState(state);
  const c = (st) => s.files.filter((f) => f.state === st).length;
  if (s.files.length === 0) return 'idle';
  if (s.halted) return 'halted';
  if (c('processing') > 0) return 'running';
  if (c('pending') > 0) {
    const touched = c('done') + c('failed') + c('canceled') > 0 || s.files.some((f) => f.bytesDone > 0);
    return touched ? 'running' : 'idle';
  }
  if (c('failed') > 0) return c('done') > 0 ? 'partial-failed' : 'failed';
  if (c('canceled') > 0) return 'canceled';
  return 'completed';
}
export function progressOf(state) {
  const s = validateState(state);
  const c = (st) => s.files.filter((f) => f.state === st).length;
  const bytesTotal = s.files.reduce((n, f) => n + f.bytesTotal, 0);
  const bytesDone = s.files.reduce((n, f) => n + f.bytesDone, 0);
  const ratio = bytesTotal > 0 ? bytesDone / bytesTotal : (s.files.length > 0 ? c('done') / s.files.length : 0);
  return {
    status: statusOf(s), totalFiles: s.files.length, doneFiles: c('done'), failedFiles: c('failed'),
    canceledFiles: c('canceled'), pendingFiles: c('pending'), processingFiles: c('processing'),
    bytesTotal, bytesDone, ratio, percent: Math.round(ratio * 1000) / 10,
  };
}
export function summary(state) {
  const s = validateState(state);
  return { status: statusOf(s), kept: s.files.filter((f) => f.kept).map((f) => f.id), removed: s.files.filter((f) => !f.kept).map((f) => f.id) };
}
export function serialize(state) { return JSON.stringify(validateState(state)); }
export function deserialize(json) {
  if (typeof json !== 'string') fail('serialized state must be a string');
  let parsed;
  try { parsed = JSON.parse(json); } catch (e) { fail(`invalid JSON: ${e.message}`); }
  return validateState(parsed);
}
