// monta-render-cancel-cleanup-ui-prep.mjs
// DOM/FS 의존 없는 순수 모듈: 내보내기 취소 상태 전이 + 정리 대상 판정 + 재시작/폐기 선택.
// 실제 파일 삭제는 하지 않는다. AI API/레시피는 OPERATIONS/applyCommand/applyRecipe 로 같은 연산을 지시한다.

export const STATES = Object.freeze(['rendering', 'cancel_requested', 'cleaning', 'completed', 'discarded']);
export const KINDS = Object.freeze(['final', 'temp', 'partial']);
export const CLEANUP_KINDS = Object.freeze(['temp', 'partial']);
export const DECISIONS = Object.freeze(['restart', 'discard']);
export const SCHEMA_VERSION = 1;

// 플랫폼 경계: 맥 기준 경로 구분자. 경로 차이는 normalizePath 하나로 격리한다.
export const PLATFORM = Object.freeze({ target: 'darwin', pathSeparator: '/', pathBoundary: 'normalizePath' });

export class RenderCancelError extends Error {
  constructor(code, message) { super(message); this.name = 'RenderCancelError'; this.code = code; }
}
const fail = (code, message) => { throw new RenderCancelError(code, message); };

export function normalizePath(value) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    fail('INVALID_PATH', 'path must be a non-empty string without NUL');
  }
  let p = value.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (p.length > 1 && p.endsWith('/')) p = p.replace(/\/+$/, '');
  return p;
}

function validateOutputs(outputs) {
  if (!Array.isArray(outputs)) fail('INVALID_OUTPUTS', 'outputs must be an array');
  return outputs.map((o, i) => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) fail('INVALID_OUTPUT', `outputs[${i}] must be an object`);
    if (!KINDS.includes(o.kind)) fail('INVALID_KIND', `outputs[${i}].kind must be one of ${KINDS.join(', ')}`);
    const path = normalizePath(o.path);
    const out = { path, kind: o.kind };
    if (o.bytes !== undefined) {
      if (typeof o.bytes !== 'number' || !Number.isFinite(o.bytes) || o.bytes < 0) {
        fail('INVALID_BYTES', `outputs[${i}].bytes must be a non-negative finite number`);
      }
      out.bytes = o.bytes;
    }
    return out;
  });
}

export function assertSession(session) {
  if (!session || typeof session !== 'object' || Array.isArray(session)) fail('INVALID_SESSION', 'session must be an object');
  if (session.version !== SCHEMA_VERSION) fail('INVALID_VERSION', `version must be ${SCHEMA_VERSION}`);
  if (typeof session.runId !== 'string' || !session.runId.trim()) fail('INVALID_RUN_ID', 'runId must be a non-empty string');
  if (!STATES.includes(session.state)) fail('INVALID_STATE', `state must be one of ${STATES.join(', ')}`);
  if (session.decision !== null && !DECISIONS.includes(session.decision)) {
    fail('INVALID_DECISION', `decision must be null or one of ${DECISIONS.join(', ')}`);
  }
  if (session.decision === 'restart' && session.state !== 'rendering') fail('INVALID_DECISION', 'restart decision requires rendering state');
  if (session.decision === 'discard' && session.state !== 'discarded') fail('INVALID_DECISION', 'discard decision requires discarded state');
  const outputs = validateOutputs(session.outputs);
  return { version: SCHEMA_VERSION, runId: session.runId, state: session.state, decision: session.decision, outputs };
}

export function createSession({ runId, outputs = [] } = {}) {
  return assertSession({ version: SCHEMA_VERSION, runId, state: 'rendering', decision: null, outputs });
}

export const OPERATIONS = Object.freeze([
  { op: 'requestCancel', summary: '진행 중 내보내기 취소 요청', from: ['rendering'], to: 'cancel_requested' },
  { op: 'beginCleanup', summary: '취소 접수 후 정리 대상 판정 단계로 전이', from: ['cancel_requested'], to: 'cleaning' },
  { op: 'completeCleanup', summary: '정리 완료 표시', from: ['cleaning'], to: 'completed' },
  { op: 'restart', summary: '재시작 선택(진행 상태로 복귀)', from: ['cancel_requested', 'cleaning', 'completed'], to: 'rendering' },
  { op: 'discard', summary: '폐기 선택', from: ['cancel_requested', 'cleaning', 'completed'], to: 'discarded' },
]);

export function describeOperations() {
  return OPERATIONS.map((o) => ({ ...o, from: [...o.from] }));
}

export function applyCommand(session, command) {
  const s = assertSession(session);
  if (!command || typeof command !== 'object' || Array.isArray(command)) fail('INVALID_COMMAND', 'command must be an object');
  const spec = OPERATIONS.find((o) => o.op === command.op);
  if (!spec) fail('UNKNOWN_OP', `unknown op: ${String(command.op)}`);
  if (!spec.from.includes(s.state)) fail('INVALID_TRANSITION', `${spec.op} not allowed from ${s.state}`);
  const decision = spec.op === 'restart' ? 'restart' : spec.op === 'discard' ? 'discard' : spec.op === 'requestCancel' ? null : s.decision;
  return assertSession({ ...s, state: spec.to, decision });
}

export function applyRecipe(session, commands) {
  if (!Array.isArray(commands)) fail('INVALID_RECIPE', 'commands must be an array');
  return commands.reduce((acc, cmd) => applyCommand(acc, cmd), session);
}

export function choose(session, choice) {
  if (!DECISIONS.includes(choice)) fail('INVALID_CHOICE', `choice must be one of ${DECISIONS.join(', ')}`);
  return applyCommand(session, { op: choice });
}

// 정리 대상 판정만 수행(삭제 없음). final은 제외, temp/partial만 포함, final과 같은 경로는 제외, 중복 제거.
export function cleanupTargets(session) {
  const s = assertSession(session);
  const finals = new Set(s.outputs.filter((o) => o.kind === 'final').map((o) => o.path));
  const seen = new Set();
  const targets = [];
  for (const o of s.outputs) {
    if (!CLEANUP_KINDS.includes(o.kind)) continue;
    if (finals.has(o.path) || seen.has(o.path)) continue;
    seen.add(o.path);
    targets.push(o.path);
  }
  return targets.sort();
}

export function serialize(session) {
  return JSON.stringify(assertSession(session));
}

export function deserialize(json) {
  if (typeof json !== 'string') fail('INVALID_SERIALIZED', 'serialized session must be a string');
  let raw;
  try { raw = JSON.parse(json); } catch { fail('INVALID_SERIALIZED', 'serialized session is not valid JSON'); }
  return assertSession(raw);
}
