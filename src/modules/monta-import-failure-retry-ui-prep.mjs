// 몬타컷 가져오기 실패 파일 재시도 큐 (DOM 의존 없는 순수 모듈)
// 모든 연산은 새 큐를 반환하며 원본을 변경하지 않는다.
export const VERSION = 1;
export const STATES = Object.freeze({ PENDING: 'pending', RETRYING: 'retrying', SUCCEEDED: 'succeeded', ABANDONED: 'abandoned' });
export const REASONS = Object.freeze({ NETWORK: 'network', PERMISSION: 'permission', UNSUPPORTED_FORMAT: 'unsupported_format',
  CORRUPT_FILE: 'corrupt_file', STORAGE_FULL: 'storage_full', DUPLICATE: 'duplicate', UNKNOWN: 'unknown' });
export const REASON_LABELS = Object.freeze({ network: '네트워크 오류', permission: '접근 권한 없음', unsupported_format: '지원하지 않는 형식',
  corrupt_file: '파일 손상', storage_full: '저장 공간 부족', duplicate: '중복 파일', unknown: '알 수 없는 오류' });
const REASON_RULES = [
  [REASONS.NETWORK, /network|timeout|timed out|offline|fetch|econn|enotfound/i],
  [REASONS.PERMISSION, /permission|eacces|eperm|access denied|forbidden/i],
  [REASONS.UNSUPPORTED_FORMAT, /unsupported|format|codec|extension|mime/i],
  [REASONS.CORRUPT_FILE, /corrupt|invalid data|parse|malformed|truncated/i],
  [REASONS.STORAGE_FULL, /storage|enospc|disk full|quota/i],
  [REASONS.DUPLICATE, /duplicate|already exists|eexist/i],
];
const VALID_STATES = new Set(Object.values(STATES));
const VALID_REASONS = new Set(Object.values(REASONS));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonNegNum = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const fail = (error) => ({ ok: false, queue: null, error });
const pass = (queue, extra = {}) => ({ ok: true, queue, ...extra });
const clone = (q) => ({ version: q.version, nextId: q.nextId, items: q.items.map((i) => ({ ...i })) });

export function classifyFailure(input) {
  const text = typeof input === 'string'
    ? input : [input?.code, input?.name, input?.message].filter(Boolean).join(' ');
  for (const [reason, re] of REASON_RULES) if (re.test(text)) return reason;
  return REASONS.UNKNOWN;
}
// 경로 구분자/유니코드 차이는 이 경계 한 곳에서만 처리한다.
export function normalizeFileName(name) {
  if (typeof name !== 'string') throw new TypeError('fileName must be a string');
  const trimmed = name.trim();
  if (!trimmed) throw new TypeError('fileName must not be empty');
  return trimmed.replace(/\\/g, '/').split('/').pop().normalize('NFC');
}
const duplicateKey = (fileName, size) => `${fileName.toLowerCase()}|${size ?? ''}`;
export function createQueue() { return { version: VERSION, nextId: 1, items: [] }; }

function validateQueue(q) {
  if (!isObj(q)) return 'invalid_queue';
  if (q.version !== VERSION) return 'unsupported_version';
  if (!Number.isInteger(q.nextId) || q.nextId < 1) return 'invalid_next_id';
  if (!Array.isArray(q.items)) return 'invalid_items';
  const ids = new Set(), keys = new Set();
  for (const it of q.items) {
    const bad = !isObj(it) ? 'invalid_item'
      : typeof it.id !== 'string' || !it.id ? 'invalid_id'
      : ids.has(it.id) ? 'duplicate_id'
      : typeof it.fileName !== 'string' || !it.fileName.trim() ? 'invalid_file_name'
      : typeof it.key !== 'string' || !it.key ? 'invalid_key'
      : keys.has(it.key) ? 'duplicate_file'
      : it.size !== null && !isNonNegNum(it.size) ? 'invalid_size'
      : !VALID_REASONS.has(it.reason) ? 'invalid_reason'
      : !VALID_STATES.has(it.state) ? 'invalid_state'
      : !Number.isInteger(it.attempts) || it.attempts < 0 ? 'invalid_attempts'
      : typeof it.lastError !== 'string' ? 'invalid_last_error' : null;
    if (bad) return bad;
    ids.add(it.id); keys.add(it.key);
  }
  return null;
}

export function addFailure(queue, input = {}) {
  const bad = validateQueue(queue);
  if (bad) return fail(bad);
  if (!isObj(input)) return fail('invalid_input');
  let fileName;
  try { fileName = normalizeFileName(input.fileName); } catch { return fail('invalid_file_name'); }
  const size = input.size ?? null;
  if (size !== null && !isNonNegNum(size)) return fail('invalid_size');
  const key = duplicateKey(fileName, size);
  if (queue.items.some((it) => it.key === key)) return fail('duplicate_file');
  const reason = VALID_REASONS.has(input.reason) ? input.reason : classifyFailure(input.error ?? input.message ?? '');
  const lastError = typeof input.error === 'string' ? input.error : (input.error?.message ?? input.message ?? '');
  let n = queue.nextId;
  while (queue.items.some((it) => it.id === `item-${n}`)) n += 1;
  const next = clone(queue);
  next.nextId = n + 1;
  next.items.push({
    id: `item-${n}`, key, fileName, size, reason,
    state: STATES.PENDING, attempts: 0, lastError: String(lastError),
  });
  return pass(next);
}

function locate(queue, id, allowedStates) {
  const bad = validateQueue(queue);
  if (bad) return { error: bad };
  const i = queue.items.findIndex((it) => it.id === id);
  if (i === -1) return { error: 'unknown_item' };
  if (!allowedStates.includes(queue.items[i].state)) return { error: 'invalid_transition' };
  return { i, next: clone(queue) };
}
export function retry(queue, id) {
  const r = locate(queue, id, [STATES.PENDING]);
  if (r.error) return fail(r.error);
  r.next.items[r.i].state = STATES.RETRYING;
  r.next.items[r.i].attempts += 1;
  return pass(r.next);
}
export function finishRetry(queue, id, result = {}) {
  const r = locate(queue, id, [STATES.RETRYING]);
  if (r.error) return fail(r.error);
  const item = r.next.items[r.i];
  if (result.ok === true) { item.state = STATES.SUCCEEDED; item.lastError = ''; } else {
    const err = result.error ?? result.message ?? 'retry failed';
    item.state = STATES.PENDING;
    item.reason = classifyFailure(err);
    item.lastError = typeof err === 'string' ? err : (err?.message ?? String(err));
  }
  return pass(r.next);
}
export function abandon(queue, id) {
  const r = locate(queue, id, [STATES.PENDING, STATES.RETRYING]);
  if (r.error) return fail(r.error);
  r.next.items[r.i].state = STATES.ABANDONED;
  return pass(r.next);
}
// ids 미지정 시 대기 중 전체. 선택 순서와 무관하게 큐에 쌓인 원래 순서로 재시도한다.
export function retryAll(queue, ids = null) {
  const bad = validateQueue(queue);
  if (bad) return fail(bad);
  let selected = null;
  if (ids !== null && ids !== undefined) {
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) return fail('invalid_ids');
    for (const id of ids) if (!queue.items.some((it) => it.id === id)) return fail('unknown_item');
    selected = new Set(ids);
  }
  const next = clone(queue);
  const retried = [];
  for (const item of next.items) {
    if (item.state !== STATES.PENDING || (selected && !selected.has(item.id))) continue;
    item.state = STATES.RETRYING;
    item.attempts += 1;
    retried.push(item.id);
  }
  return pass(next, { retried });
}
// AI API/레시피가 그대로 지시할 수 있는 단일 연산 진입점
export function applyAction(queue, action) {
  if (!isObj(action) || typeof action.type !== 'string') return fail('invalid_action');
  switch (action.type) {
    case 'add_failure': return addFailure(queue, action.item ?? action);
    case 'retry': return retry(queue, action.id);
    case 'finish_retry': return finishRetry(queue, action.id, { ok: action.ok, error: action.error });
    case 'abandon': return abandon(queue, action.id);
    case 'retry_all': return retryAll(queue, action.ids ?? null);
    default: return fail('unknown_action');
  }
}
export function runRecipe(queue, actions) {
  if (!Array.isArray(actions)) return { ...fail('invalid_actions'), step: -1 };
  let current = queue;
  for (let step = 0; step < actions.length; step += 1) {
    const res = applyAction(current, actions[step]);
    if (!res.ok) return { ok: false, queue: current, error: res.error, step };
    current = res.queue;
  }
  return { ok: true, queue: current };
}
export function serialize(queue) {
  const bad = validateQueue(queue);
  if (bad) return fail(bad);
  return pass(JSON.stringify(queue));
}
export function deserialize(text) {
  if (typeof text !== 'string') return fail('invalid_json');
  let parsed;
  try { parsed = JSON.parse(text); } catch { return fail('invalid_json'); }
  const bad = validateQueue(parsed);
  return bad ? fail(bad) : pass(parsed);
}
export function countByState(queue) {
  const counts = { pending: 0, retrying: 0, succeeded: 0, abandoned: 0 };
  for (const item of queue.items) counts[item.state] += 1;
  return counts;
}
