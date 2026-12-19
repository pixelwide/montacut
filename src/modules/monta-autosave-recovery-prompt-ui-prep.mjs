// monta-autosave-recovery-prompt-ui-prep.mjs — DOM-free autosave recovery prompt rules:
// candidate eligibility, default choice, diff summary, backup naming, strict serialization.
export const VERSION = 1;
export const KINDS = Object.freeze(['autosave', 'manual']);
export const REASONS = Object.freeze({ ok: 'ok', missing: 'missing', corrupt: 'corrupt', versionMismatch: 'version-mismatch' });
export const CHOICE_LABELS = Object.freeze({ autosave: '자동저장본 복구', manual: '마지막 수동 저장본 복구', none: '복구할 항목 없음' });
const CHOICE_ALIASES = Object.freeze({
  auto: 'auto', recommended: 'auto', 추천: 'auto',
  autosave: 'autosave', 자동저장: 'autosave', 자동저장본: 'autosave',
  manual: 'manual', 수동저장: 'manual', 수동저장본: 'manual', '마지막 수동 저장본': 'manual',
});
export class RecoveryPromptError extends Error {
  constructor(errors) { super(`invalid recovery prompt input: ${errors.join('; ')}`); this.name = 'RecoveryPromptError'; this.errors = errors; }
}
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isNonNegInt = (v) => Number.isInteger(v) && v >= 0;
const sign = (n) => (n > 0 ? `+${n}` : String(n));
const fail = (errors) => { throw new RecoveryPromptError(errors); };
const deepFreeze = (o) => { for (const v of Object.values(o)) if (v !== null && typeof v === 'object') deepFreeze(v); return Object.freeze(o); };
// 후보 정규화: 필드 타입을 엄격히 검사(잘못된 입력 거부), 선택 필드는 기본값 채움.
function normalizeCandidate(kind, raw) {
  if (raw === undefined || raw === null) return null;
  if (!isObj(raw)) fail([`${kind}: must be an object or null`]);
  const errors = [];
  if (!isNum(raw.savedAtMs)) errors.push(`${kind}.savedAtMs: must be a finite number`);
  if (!isNonNegInt(raw.editCount)) errors.push(`${kind}.editCount: must be a non-negative integer`);
  if (!Number.isInteger(raw.version)) errors.push(`${kind}.version: must be an integer`);
  if (raw.corrupt !== undefined && typeof raw.corrupt !== 'boolean') errors.push(`${kind}.corrupt: must be a boolean`);
  const stats = {};
  if (raw.stats !== undefined) {
    if (!isObj(raw.stats)) errors.push(`${kind}.stats: must be an object`);
    else for (const [k, v] of Object.entries(raw.stats)) { if (!isNum(v)) errors.push(`${kind}.stats.${k}: must be a finite number`); else stats[k] = v; }
  }
  if (errors.length) fail(errors);
  return { kind, savedAtMs: raw.savedAtMs, editCount: raw.editCount, version: raw.version, corrupt: raw.corrupt === true, stats };
}
// 후보 판정: 손상 → 버전 불일치 순으로 제외 사유를 결정.
function classify(kind, c, supportedVersion) {
  if (!c) return { kind, eligible: false, reason: 'missing', savedAtMs: null, editCount: null, version: null, corrupt: false, stats: {} };
  const reason = c.corrupt ? 'corrupt' : c.version !== supportedVersion ? 'version-mismatch' : 'ok';
  return { kind, eligible: reason === 'ok', reason, savedAtMs: c.savedAtMs, editCount: c.editCount, version: c.version, corrupt: c.corrupt, stats: c.stats };
}
// 자동저장본 - 수동 저장본 기준의 차이 요약(둘 다 존재할 때만).
function buildDiff(autosave, manual) {
  if (!autosave || !manual) return { available: false, timeDeltaMs: null, editDelta: null, statsDelta: {}, summary: null };
  const timeDeltaMs = autosave.savedAtMs - manual.savedAtMs;
  const editDelta = autosave.editCount - manual.editCount;
  const statsDelta = {};
  const keys = new Set([...Object.keys(autosave.stats), ...Object.keys(manual.stats)]);
  for (const k of [...keys].sort()) { const d = (autosave.stats[k] ?? 0) - (manual.stats[k] ?? 0); if (d !== 0) statsDelta[k] = d; }
  const parts = [`시각 ${sign(timeDeltaMs)}ms`, `편집 ${sign(editDelta)}회`];
  for (const [k, d] of Object.entries(statsDelta)) parts.push(`${k} ${sign(d)}`);
  return { available: true, timeDeltaMs, editDelta, statsDelta, summary: parts.join(' · ') };
}
function parsePreference(v) {
  if (v === undefined || v === null) return 'auto';
  const key = typeof v === 'string' ? v.trim() : '';
  if (!key || !Object.hasOwn(CHOICE_ALIASES, key)) fail([`preference: unknown "${v}"`]);
  return CHOICE_ALIASES[key];
}
function pickRecommended(a, m) {
  if (a.eligible && m.eligible) {
    if (a.savedAtMs > m.savedAtMs || (a.savedAtMs === m.savedAtMs && a.editCount > m.editCount)) return 'autosave';
    return 'manual';
  }
  return a.eligible ? 'autosave' : m.eligible ? 'manual' : null;
}
// 기본 선택 결정: 자동저장본이 수동 저장본보다 최신(동시각이면 편집 수 우선)일 때만 자동저장본 추천.
export function selectRecovery(input, options = {}) {
  if (!isObj(input)) fail(['input: must be an object']);
  if (!isObj(options)) fail(['options: must be an object']);
  const supportedVersion = options.supportedVersion ?? VERSION;
  if (!Number.isInteger(supportedVersion)) fail(['supportedVersion: must be an integer']);
  const preference = parsePreference(options.preference ?? input.preference);
  const aRaw = normalizeCandidate('autosave', input.autosave);
  const mRaw = normalizeCandidate('manual', input.manual);
  const autosave = classify('autosave', aRaw, supportedVersion);
  const manual = classify('manual', mRaw, supportedVersion);
  const recommended = pickRecommended(autosave, manual);
  let selected = recommended;
  let selection = recommended ? 'recommended' : 'none';
  let fallbackFrom = null;
  if (preference !== 'auto') {
    const wanted = preference === 'autosave' ? autosave : manual;
    if (wanted.eligible) { selected = preference; selection = 'preference'; }
    else if (recommended) { selected = recommended; selection = 'fallback'; fallbackFrom = preference; }
  }
  return deepFreeze({
    version: VERSION, supportedVersion, preference,
    candidates: { autosave, manual },
    eligible: [autosave, manual].filter((c) => c.eligible).map((c) => c.kind),
    recommended, selected, selection, fallbackFrom,
    diff: buildDiff(aRaw, mRaw),
  });
}
// AI/API·레시피 진입점: choice(영문/한글 별칭)로 같은 연산을 지시.
export function resolveRecovery(input) {
  if (!isObj(input)) fail(['directive: must be an object']);
  const { choice, preference, ...rest } = input;
  return selectRecovery(rest, { preference: parsePreference(choice ?? preference) });
}
// --- platform boundary: portable file-name rules (no fs/path imports; dev target macOS) ---
const BAD_NAME_CHARS = /[\u0000-\u001f<>:"/\\|?*]/;
const BACKUP_TAGS = Object.freeze({ autosave: 'autosave-recovery', manual: 'manual-recovery' });
function baseNameOf(p) {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}
function splitExt(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? [name.slice(0, i), name.slice(i)] : [name, ''];
}
function utcStamp(nowMs) {
  return new Date(nowMs).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '').replace('T', '-');
}
// 복구 후 원본 보존: 원본 stem 뒤에 UTC 타임스탬프 태그를 붙인 백업 이름(충돌 시 -2, -3...).
export function buildBackupPlan(input) {
  if (!isObj(input)) fail(['backup input: must be an object']);
  const errors = [];
  const rawPath = input.fileName ?? input.filePath;
  if (typeof rawPath !== 'string' || !rawPath.trim()) errors.push('fileName: non-empty string required');
  if (!isNum(input.nowMs) || Number.isNaN(new Date(input.nowMs).getTime())) errors.push('nowMs: valid epoch ms required');
  const recoveredKind = input.recoveredKind ?? 'autosave';
  if (!Object.hasOwn(BACKUP_TAGS, recoveredKind)) errors.push(`recoveredKind: unknown "${recoveredKind}"`);
  const existing = input.existingNames ?? [];
  if (!Array.isArray(existing) || existing.some((x) => typeof x !== 'string')) errors.push('existingNames: string array required');
  if (errors.length) fail(errors);
  const sourceName = baseNameOf(rawPath.trim());
  if (!sourceName || sourceName === '.' || sourceName === '..' || BAD_NAME_CHARS.test(sourceName)) fail([`fileName: invalid name "${rawPath}"`]);
  const [stem, ext] = splitExt(sourceName);
  const tag = BACKUP_TAGS[recoveredKind];
  const stamp = utcStamp(input.nowMs);
  const taken = new Set(existing.map((x) => x.toLowerCase()));
  let backupName = `${stem}.${tag}-${stamp}${ext}`;
  for (let i = 2; taken.has(backupName.toLowerCase()); i += 1) backupName = `${stem}.${tag}-${stamp}-${i}${ext}`;
  return deepFreeze({ sourceName, backupName, tag, stamp, recoveredKind, preserveOriginal: true });
}
const STATE_KEYS = ['version', 'preference', 'supportedVersion', 'autosave', 'manual'];
const CANDIDATE_KEYS = ['savedAtMs', 'editCount', 'version', 'corrupt', 'stats'];
function candidatePayload(c) {
  if (!c || c.reason === 'missing') return null;
  return { savedAtMs: c.savedAtMs, editCount: c.editCount, version: c.version, corrupt: c.corrupt, stats: { ...c.stats } };
}
export function serializeRecovery(result) {
  if (!isObj(result) || !isObj(result.candidates)) fail(['result: selectRecovery() output required']);
  return JSON.stringify({
    version: VERSION, preference: parsePreference(result.preference), supportedVersion: result.supportedVersion ?? VERSION,
    autosave: candidatePayload(result.candidates.autosave), manual: candidatePayload(result.candidates.manual),
  });
}
export function deserializeRecovery(json) {
  if (typeof json !== 'string') fail(['json: must be a string']);
  let data;
  try { data = JSON.parse(json); } catch { fail(['json: parse error']); }
  if (!isObj(data)) fail(['recovery: must be an object']);
  const errors = [];
  for (const k of Object.keys(data)) if (!STATE_KEYS.includes(k)) errors.push(`recovery.${k}: unknown key`);
  if (data.version !== VERSION) errors.push(`version: must be ${VERSION}`);
  if (!Number.isInteger(data.supportedVersion ?? VERSION)) errors.push('supportedVersion: must be an integer');
  for (const kind of KINDS) {
    const c = data[kind];
    if (c === undefined || c === null) continue;
    if (!isObj(c)) { errors.push(`${kind}: must be an object or null`); continue; }
    for (const k of Object.keys(c)) if (!CANDIDATE_KEYS.includes(k)) errors.push(`${kind}.${k}: unknown key`);
  }
  if (errors.length) fail(errors);
  return selectRecovery({ autosave: data.autosave ?? null, manual: data.manual ?? null },
    { supportedVersion: data.supportedVersion ?? VERSION, preference: parsePreference(data.preference) });
}
