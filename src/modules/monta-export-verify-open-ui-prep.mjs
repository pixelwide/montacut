// Pure verify/open model for MontaCut export-complete UI.
// No DOM, Node, or platform APIs. All platform differences live in PLATFORMS (mac first).
export const STATUS_LABELS = Object.freeze({ ok: '정상', warn: '경고', fail: '실패' });
const STATUSES = new Set(['ok', 'warn', 'fail']);
export const OPERATION_TYPES = Object.freeze(['verify', 'plan', 'serialize', 'deserialize', 'summarize']);
const OPS = new Set(OPERATION_TYPES);
const DEFAULT_SIZE_TOLERANCE = 0.1;
const DEFAULT_DURATION_TOLERANCE_SEC = 0.5;
const ACTION_LABELS = { openFolder: '폴더 열기', play: '재생', copyPath: '경로 복사' };
// Platform-dependent open commands, one place. Mac (darwin) is the dev baseline and listed first.
export const PLATFORMS = Object.freeze({
  darwin: { label: 'macOS',
    openFolder: (p) => ({ command: 'open', args: ['-R', p] }),
    play: (p) => ({ command: 'open', args: [p] }),
    copyPath: (p) => ({ command: 'pbcopy', args: [], stdin: p }) },
  win32: { label: 'Windows',
    openFolder: (p) => ({ command: 'explorer', args: [`/select,${p}`] }),
    play: (p) => ({ command: 'cmd', args: ['/c', 'start', '', p] }),
    copyPath: (p) => ({ command: 'clip', args: [], stdin: p }) },
  linux: { label: 'Linux',
    openFolder: (p) => ({ command: 'xdg-open', args: [dirOf(p)] }),
    play: (p) => ({ command: 'xdg-open', args: [p] }),
    copyPath: (p) => ({ command: 'xclip', args: ['-selection', 'clipboard'], stdin: p }) },
});
export const PLATFORM_ORDER = Object.freeze(['darwin', 'win32', 'linux']);
const isText = (v) => typeof v === 'string' && v.trim().length > 0;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) || '/' : '.');
const check = (id, status, detail) => ({ id, status, detail });
const fail = (msg) => { throw new TypeError(msg); };
export function listPlatforms() {
  return PLATFORM_ORDER.map((id) => ({ id, label: PLATFORMS[id].label, primary: id === 'darwin' }));
}
function normalizeActual(raw) {
  if (!isObj(raw)) fail('actual: object required');
  if (typeof raw.exists !== 'boolean') fail('actual.exists: boolean required');
  const sizeBytes = raw.sizeBytes ?? null;
  if (sizeBytes !== null && (!isNum(sizeBytes) || sizeBytes < 0)) fail('actual.sizeBytes: non-negative number or null required');
  const durationSec = raw.durationSec ?? null;
  if (durationSec !== null && (!isNum(durationSec) || durationSec < 0)) fail('actual.durationSec: non-negative number or null required');
  return { exists: raw.exists, sizeBytes, durationSec };
}
function normalizeExpected(raw = {}) {
  if (!isObj(raw)) fail('expected: object required');
  const sizeToleranceRatio = raw.sizeToleranceRatio ?? DEFAULT_SIZE_TOLERANCE;
  if (!isNum(sizeToleranceRatio) || sizeToleranceRatio < 0) fail('expected.sizeToleranceRatio: non-negative number required');
  const durationToleranceSec = raw.durationToleranceSec ?? DEFAULT_DURATION_TOLERANCE_SEC;
  if (!isNum(durationToleranceSec) || durationToleranceSec < 0) fail('expected.durationToleranceSec: non-negative number required');
  if (raw.sizeBytes !== undefined && (!isNum(raw.sizeBytes) || raw.sizeBytes <= 0)) fail('expected.sizeBytes: positive number required');
  if (raw.durationSec !== undefined && (!isNum(raw.durationSec) || raw.durationSec < 0)) fail('expected.durationSec: non-negative number required');
  return { sizeBytes: raw.sizeBytes ?? null, durationSec: raw.durationSec ?? null, sizeToleranceRatio, durationToleranceSec };
}
export function verifyExportFile(input) {
  if (!isObj(input)) fail('input: object required');
  if (!isText(input.outputPath)) fail('outputPath: non-empty string required');
  const actual = normalizeActual(input.actual);
  const expected = normalizeExpected(input.expected);
  const checks = [];
  if (!actual.exists) {
    checks.push(check('exists', 'fail', '파일이 없습니다'), check('size', 'warn', '확인 불가'), check('duration', 'warn', '확인 불가'));
  } else {
    checks.push(check('exists', 'ok', '파일 확인'));
    if (actual.sizeBytes === null) checks.push(check('size', 'warn', '크기를 읽을 수 없음'));
    else if (actual.sizeBytes === 0) checks.push(check('size', 'fail', '빈 파일(0바이트)'));
    else if (expected.sizeBytes === null) checks.push(check('size', 'ok', `${actual.sizeBytes}바이트`));
    else {
      const ratio = Math.abs(actual.sizeBytes - expected.sizeBytes) / expected.sizeBytes;
      const s = ratio <= 0.01 ? 'ok' : ratio <= expected.sizeToleranceRatio ? 'warn' : 'fail';
      checks.push(check('size', s, `예상 대비 ${(ratio * 100).toFixed(1)}% 차이`));
    }
    if (expected.durationSec === null) checks.push(check('duration', 'ok', '기준 없음'));
    else if (actual.durationSec === null) checks.push(check('duration', 'warn', '재생시간을 읽을 수 없음'));
    else {
      const diff = Math.abs(actual.durationSec - expected.durationSec), tol = expected.durationToleranceSec;
      checks.push(check('duration', diff <= tol ? 'ok' : diff <= tol * 2 ? 'warn' : 'fail', `예상 대비 ${diff.toFixed(2)}초 차이`));
    }
  }
  const status = checks.some((c) => c.status === 'fail') ? 'fail' : checks.some((c) => c.status === 'warn') ? 'warn' : 'ok';
  return { outputPath: input.outputPath, status, statusLabel: STATUS_LABELS[status], checks };
}
export function planOpenActions(verification, options = {}) {
  if (!isObj(verification) || !isText(verification.outputPath) || !Array.isArray(verification.checks)) fail('verification: verifyExportFile result required');
  const platform = options.platform ?? 'darwin';
  if (!PLATFORMS[platform]) fail(`platform: ${PLATFORM_ORDER.join('|')} required`);
  const path = verification.outputPath;
  const exists = verification.checks.some((c) => c.id === 'exists' && c.status === 'ok');
  const playable = exists && options.playable !== false;
  const table = PLATFORMS[platform];
  const build = (id, available, reason) => {
    const action = { id, label: ACTION_LABELS[id], available };
    if (available) Object.assign(action, table[id](path));
    else action.reason = reason;
    return action;
  };
  return {
    platform,
    platformLabel: table.label,
    actions: [
      build('openFolder', exists, '파일 없음'),
      build('play', playable, options.playable === false ? '재생 불가 형식' : '파일 없음'),
      build('copyPath', true),
    ],
  };
}
export function buildVerifyOpenReport(input) {
  if (!isObj(input)) fail('input: object required');
  const verification = verifyExportFile(input);
  const plan = planOpenActions(verification, { platform: input.platform, playable: input.playable });
  return { version: 1, outputPath: verification.outputPath, platform: plan.platform, verification, plan };
}
export function serializeReport(report) {
  return JSON.stringify(validateReport(report));
}
export function deserializeReport(text) {
  if (typeof text !== 'string') fail('text: JSON string required');
  let parsed;
  try { parsed = JSON.parse(text); } catch { fail('text: valid JSON required'); }
  return validateReport(parsed);
}
function validateReport(raw) {
  if (!isObj(raw)) fail('report: object required');
  if (raw.version !== 1) fail('report.version: 1 required');
  if (!isText(raw.outputPath)) fail('report.outputPath: non-empty string required');
  if (!PLATFORMS[raw.platform]) fail('report.platform: unsupported');
  const v = raw.verification;
  if (!isObj(v) || v.outputPath !== raw.outputPath || !STATUSES.has(v.status) || !Array.isArray(v.checks)) fail('report.verification: invalid');
  const checks = v.checks.map((c, i) => {
    if (!isObj(c) || !isText(c.id) || !STATUSES.has(c.status) || typeof c.detail !== 'string') fail(`report.verification.checks[${i}]: invalid`);
    return check(c.id, c.status, c.detail);
  });
  const p = raw.plan;
  if (!isObj(p) || p.platform !== raw.platform || !Array.isArray(p.actions)) fail('report.plan: invalid');
  const actions = p.actions.map((a, i) => {
    if (!isObj(a) || !ACTION_LABELS[a.id] || typeof a.label !== 'string' || typeof a.available !== 'boolean') fail(`report.plan.actions[${i}]: invalid`);
    const out = { id: a.id, label: a.label, available: a.available };
    if (!a.available) {
      if (!isText(a.reason)) fail(`report.plan.actions[${i}].reason: required`);
      return { ...out, reason: a.reason };
    }
    if (!isText(a.command) || !Array.isArray(a.args) || !a.args.every((x) => typeof x === 'string')) fail(`report.plan.actions[${i}]: command invalid`);
    Object.assign(out, { command: a.command, args: [...a.args] });
    if (a.stdin !== undefined) { if (typeof a.stdin !== 'string') fail(`report.plan.actions[${i}].stdin: string required`); out.stdin = a.stdin; }
    return out;
  });
  return {
    version: 1,
    outputPath: raw.outputPath,
    platform: raw.platform,
    verification: { outputPath: v.outputPath, status: v.status, statusLabel: STATUS_LABELS[v.status], checks },
    plan: { platform: p.platform, platformLabel: PLATFORMS[p.platform].label, actions },
  };
}
export function summarizeReport(report) {
  const r = validateReport(report);
  const can = (id) => Boolean(r.plan.actions.find((a) => a.id === id)?.available);
  return {
    status: r.verification.status,
    statusLabel: r.verification.statusLabel,
    platform: r.platform,
    canOpenFolder: can('openFolder'),
    canPlay: can('play'),
    canCopyPath: can('copyPath'),
  };
}
export function runVerifyOpenOperation(report, op) {
  if (!isObj(op) || !OPS.has(op.type)) fail(`op.type: ${OPERATION_TYPES.join('|')} required`);
  if (op.type === 'deserialize') return deserializeReport(op.text);
  const r = validateReport(report);
  if (op.type === 'serialize') return serializeReport(r);
  if (op.type === 'summarize') return summarizeReport(r);
  if (op.type === 'verify') {
    return buildVerifyOpenReport({ outputPath: op.outputPath ?? r.outputPath, actual: op.actual, expected: op.expected, platform: op.platform ?? r.platform, playable: op.playable });
  }
  const exists = r.verification.checks.some((c) => c.id === 'exists' && c.status === 'ok');
  return buildVerifyOpenReport({ outputPath: r.outputPath, actual: op.actual ?? { exists, sizeBytes: null, durationSec: null }, expected: op.expected, platform: op.platform ?? r.platform, playable: op.playable });
}
